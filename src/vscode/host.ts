import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { HelixEngine } from '../core/engine';
import {
  HelixRange,
  HostBridge,
  JumpLabelTarget,
  PromptRequest,
  ShellResult,
  ShellRunOptions,
  StatusInfo,
  TextEdit,
  TreeSitterBridge,
  ViewportInfo,
} from '../core/types';
import { openHelixCommandPalette } from './menus';
import { openHelixPrompt } from './prompt';
import { HelixUI } from './ui';

/**
 * VS Code implementation of `HostBridge`.
 * Bridges our pure HelixEngine cleanly to VS Code editors, LSP providers, pickers,
 * window groups, clipboard, shell processes, and Tree-sitter.
 */
export class VSCodeHost implements HostBridge {
  engine!: HelixEngine;
  treeSitter?: TreeSitterBridge;

  /** Guard flag preventing selection feedback loops when the engine updates VS Code selections. */
  isInternalUpdate = false;

  previousEditorUri: vscode.Uri | undefined;
  lastModifiedDocumentUri: vscode.Uri | undefined;
  private activeEditorUri: vscode.Uri | undefined;
  private lastActiveEditor: vscode.TextEditor | undefined;
  private lastProgrammaticSnapshot: { uri: string; selections: vscode.Selection[] } | null = null;
  private shellOutputChannel: vscode.OutputChannel | undefined;

  constructor(
    private readonly ui: HelixUI,
    private readonly reloadConfigCallback: () => Promise<void>,
    private readonly isDisabledCallback: () => boolean,
    private readonly onSidebarStateChange?: (open: boolean | 'toggle') => void,
  ) {}

  trackActiveEditorChange(editor: vscode.TextEditor | undefined): void {
    if (!editor) return;
    this.lastActiveEditor = editor;
    if (this.activeEditorUri && this.activeEditorUri.toString() !== editor.document.uri.toString()) {
      this.previousEditorUri = this.activeEditorUri;
    }
    this.activeEditorUri = editor.document.uri;
  }

  trackDocumentModified(doc: vscode.TextDocument): void {
    if (doc.uri.scheme === 'file' || doc.uri.scheme === 'untitled') {
      this.lastModifiedDocumentUri = doc.uri;
    }
  }

  private get editor(): vscode.TextEditor | undefined {
    const active = vscode.window.activeTextEditor;
    if (active) {
      this.lastActiveEditor = active;
      return active;
    }
    if (this.lastActiveEditor && !this.lastActiveEditor.document.isClosed) {
      return this.lastActiveEditor;
    }
    return undefined;
  }

  getUri(): string {
    return this.editor?.document.uri.toString() ?? '';
  }

  getLanguageId(): string {
    return this.editor?.document.languageId ?? 'plaintext';
  }

  getText(): string {
    return this.editor?.document.getText() ?? '';
  }

  getVersion(): number {
    return this.editor?.document.version ?? -1;
  }

  getEol(): '\n' | '\r\n' {
    return this.editor?.document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  }

  getTabSize(): number {
    const raw = this.editor?.options.tabSize;
    return typeof raw === 'number' ? raw : 2;
  }

  getInsertSpaces(): boolean {
    const raw = this.editor?.options.insertSpaces;
    return typeof raw === 'boolean' ? raw : true;
  }

  getViewport(): ViewportInfo {
    const vr = this.editor?.visibleRanges[0];
    if (!vr) return { topLine: 0, bottomLine: 30, height: 30 };
    return {
      topLine: vr.start.line,
      bottomLine: vr.end.line,
      height: Math.max(1, vr.end.line - vr.start.line + 1),
    };
  }

  async applyEdits(edits: TextEdit[]): Promise<boolean> {
    const editor = this.editor;
    if (!editor || edits.length === 0) return true;

    this.isInternalUpdate = true;
    try {
      const ok = await editor.edit(
        (builder) => {
          for (const edit of edits) {
            const start = editor.document.positionAt(edit.start);
            const end = editor.document.positionAt(edit.end);
            if (edit.start === edit.end) {
              builder.insert(start, edit.newText);
            } else if (edit.newText.length === 0) {
              builder.delete(new vscode.Range(start, end));
            } else {
              builder.replace(new vscode.Range(start, end), edit.newText);
            }
          }
        },
        { undoStopBefore: true, undoStopAfter: true },
      );
      return ok;
    } finally {
      this.isInternalUpdate = false;
    }
  }

  setSelections(ranges: HelixRange[], primaryIndex: number): void {
    const editor = this.editor;
    if (!editor || ranges.length === 0) return;

    this.isInternalUpdate = true;
    try {
      // VS Code treats selections[0] as the primary selection.
      const ordered: HelixRange[] =
        ranges.length === 1
          ? ranges
          : [ranges[primaryIndex] ?? ranges[0], ...ranges.filter((_, idx) => idx !== primaryIndex)];
      const doc = editor.document;
      const isCrlf = doc.eol === vscode.EndOfLine.CRLF;
      const isModal = this.engine.mode !== 'insert';

      const vsSelections = ordered.map((r) => {
        const len = Math.abs(r.head - r.anchor);
        // For single-character block cursors in Normal/Select mode, emit a 0-width VS Code
        // selection at the cursor character so VS Code draws ONE crisp block cursor directly on
        // that char instead of a 2-char highlight + single-char selectionHighlight spam across the file!
        if (isModal && len <= 1) {
          let cursorOffset: number;
          if (r.head > r.anchor) {
            let step = 1;
            if (isCrlf && r.head >= 2) {
              const pair = doc.getText(new vscode.Range(doc.positionAt(r.head - 2), doc.positionAt(r.head)));
              if (pair === '\r\n') step = 2;
            }
            cursorOffset = Math.max(0, r.head - step);
          } else {
            cursorOffset = Math.max(0, r.head);
          }
          const pos = doc.positionAt(cursorOffset);
          return new vscode.Selection(pos, pos);
        }
        return new vscode.Selection(doc.positionAt(r.anchor), doc.positionAt(r.head));
      });
      this.lastProgrammaticSnapshot = {
        uri: editor.document.uri.toString(),
        selections: vsSelections,
      };
      editor.selections = vsSelections;
      this.ui.updateSecondarySelections(editor, ranges, primaryIndex);
      this.ui.updateCursorLineHighlight(editor, this.isDisabledCallback());
      this.ui.updateDiagnostics(editor, this.isDisabledCallback());
    } finally {
      this.isInternalUpdate = false;
    }
  }

  /**
   * Returns true if `selections` on `uri` is the exact async echo of our own `setSelections()`.
   * Any other change (including VS Code restoring a tab's saved scroll/cursor position with
   * `e.kind === undefined`) returns false so the engine syncs the true cursor position!
   */
  isProgrammaticSelectionEcho(uri: string, selections: readonly vscode.Selection[]): boolean {
    const snap = this.lastProgrammaticSnapshot;
    if (!snap || snap.uri !== uri || snap.selections.length !== selections.length) {
      return false;
    }
    return snap.selections.every(
      (s, i) => s.anchor.isEqual(selections[i].anchor) && s.active.isEqual(selections[i].active),
    );
  }

  clearProgrammaticSnapshot(): void {
    this.lastProgrammaticSnapshot = null;
  }

  revealOffset(offset: number, align: 'default' | 'center' | 'top' | 'bottom' = 'default'): void {
    const editor = this.editor;
    if (!editor) return;
    const pos = editor.document.positionAt(offset);
    const range = new vscode.Range(pos, pos);
    const revealMap: Record<typeof align, vscode.TextEditorRevealType> = {
      default: vscode.TextEditorRevealType.Default,
      center: vscode.TextEditorRevealType.InCenter,
      top: vscode.TextEditorRevealType.AtTop,
      bottom: vscode.TextEditorRevealType.Default,
    };
    if (align === 'bottom') {
      void vscode.commands.executeCommand('revealLine', { lineNumber: pos.line, at: 'bottom' });
    } else {
      editor.revealRange(range, revealMap[align]);
    }
  }

  scrollLines(delta: number): void {
    const direction = delta >= 0 ? 'down' : 'up';
    void vscode.commands.executeCommand('editorScroll', {
      to: direction,
      by: 'line',
      value: Math.abs(delta),
    });
  }

  flashRanges(ranges: { start: number; end: number }[]): void {
    this.ui.flashRanges(this.editor, ranges);
  }

  async moveVisualLines(
    ranges: HelixRange[],
    _primaryIndex: number,
    delta: -1 | 1,
    count: number,
  ): Promise<number[] | null> {
    const editor = this.editor;
    if (!editor || ranges.length === 0) return null;
    const wordWrap = vscode.workspace
      .getConfiguration('editor', editor.document.uri)
      .get<string>('wordWrap', 'off');
    if (wordWrap === 'off') return null;

    const doc = editor.document;
    const isCrlf = doc.eol === vscode.EndOfLine.CRLF;
    this.isInternalUpdate = true;
    try {
      const initialSelections = ranges.map((r) => {
        let cursorOffset: number;
        if (r.head > r.anchor) {
          let step = 1;
          if (isCrlf && r.head >= 2) {
            const pair = doc.getText(new vscode.Range(doc.positionAt(r.head - 2), doc.positionAt(r.head)));
            if (pair === '\r\n') step = 2;
          }
          cursorOffset = Math.max(0, r.head - step);
        } else {
          cursorOffset = Math.max(0, r.head);
        }
        const pos = doc.positionAt(cursorOffset);
        return new vscode.Selection(pos, pos);
      });
      editor.selections = initialSelections;
      await vscode.commands.executeCommand('cursorMove', {
        to: delta > 0 ? 'down' : 'up',
        by: 'wrappedLine',
        value: count,
      });
      if (editor.selections.length !== ranges.length) return null;
      return editor.selections.map((sel) => doc.offsetAt(sel.active));
    } finally {
      this.isInternalUpdate = false;
    }
  }

  showJumpLabels(targets: JumpLabelTarget[], typedPrefix: string): void {
    this.ui.showJumpLabels(this.editor, targets, typedPrefix);
  }

  clearJumpLabels(): void {
    this.ui.clearJumpLabels(this.editor);
  }

  async readClipboard(): Promise<string> {
    return vscode.env.clipboard.readText();
  }

  async writeClipboard(text: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
  }

  async openPrompt(request: PromptRequest): Promise<string | undefined> {
    return openHelixPrompt(request, this.ui, {
      smartCase: this.engine.config.smartCaseSearch,
      searchHistory: this.engine.registers.getSearchHistory(),
      commandHistory: this.engine.registers.getCommandHistory(),
    });
  }

  runShell(command: string, stdin?: string, options?: ShellRunOptions): Promise<ShellResult> {
    const shellSpec = this.engine.config.shell.length > 0 ? this.engine.config.shell : ['sh', '-c'];
    const bin = shellSpec[0];
    const args = [...shellSpec.slice(1), command];
    const cwd =
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      (this.editor ? path.dirname(this.editor.document.uri.fsPath) : os.homedir());

    let outputChannel: vscode.OutputChannel | undefined;
    if (options?.streamToOutput) {
      if (!this.shellOutputChannel) {
        this.shellOutputChannel = vscode.window.createOutputChannel('Helix Shell');
      }
      outputChannel = this.shellOutputChannel;
      outputChannel.appendLine(`$ ${command}`);
      outputChannel.show(true);
    }

    return Promise.resolve(
      vscode.window.withProgress<ShellResult>(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Helix: ${options?.label ?? command}`,
          cancellable: true,
        },
        (progress, token) =>
          new Promise<ShellResult>((resolve) => {
            const child = spawn(bin, args, { cwd });
            let stdout = '';
            let stderr = '';
            let cancelled = false;

            const cancelSub = token.onCancellationRequested(() => {
              cancelled = true;
              try {
                child.kill('SIGTERM');
              } catch {
                // ignore
              }
            });

            const handleChunk = (text: string, isErr: boolean) => {
              if (isErr) stderr += text;
              else stdout += text;
              options?.onChunk?.(text);
              outputChannel?.append(text);
              const lastLine = text.trim().split(/\r?\n/).pop();
              if (lastLine) {
                progress.report({ message: lastLine.slice(0, 80) });
              }
            };

            child.stdout.on('data', (chunk: Buffer) => handleChunk(chunk.toString('utf8'), false));
            child.stderr.on('data', (chunk: Buffer) => handleChunk(chunk.toString('utf8'), true));
            child.on('error', (err) => {
              cancelSub.dispose();
              resolve({ stdout: '', stderr: err.message, exitCode: 1, cancelled });
            });
            child.on('close', (code) => {
              cancelSub.dispose();
              if (outputChannel) outputChannel.appendLine(`\n[exit ${code ?? 0}${cancelled ? ' (cancelled)' : ''}]`);
              resolve({ stdout, stderr, exitCode: code ?? (cancelled ? 130 : 0), cancelled });
            });

            if (stdin !== undefined) {
              child.stdin.write(stdin);
            }
            child.stdin.end();
          }),
      ),
    );
  }

  getDiagnosticsAtOffset(offset: number): string[] {
    const editor = this.editor;
    if (!editor) return [];
    const pos = editor.document.positionAt(offset);
    const all = vscode.languages.getDiagnostics(editor.document.uri);
    const onLine = all.filter((d) => pos.line >= d.range.start.line && pos.line <= d.range.end.line);
    return onLine.map((d) => {
      const source = d.source ? `[${d.source}] ` : '';
      return `${source}${d.message}`;
    });
  }

  async openLocation(uriStr: string, ranges: HelixRange[], primaryIndex: number): Promise<void> {
    try {
      const uri = vscode.Uri.parse(uriStr);
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc);
      this.setSelections(ranges, primaryIndex);
      if (ranges[primaryIndex]) {
        this.revealOffset(ranges[primaryIndex].head, 'center');
      }
    } catch {
      // Ignore unreachable URI
    }
  }

  onStateChange(status: StatusInfo): void {
    const disabled = this.isDisabledCallback();
    this.ui.updateStatus(status, disabled);
    this.ui.applyEditorAppearance(this.editor, status.mode, this.engine.config.lineNumber, disabled);
  }

  async executeHostCommand(command: string, args?: Record<string, unknown>): Promise<void> {
    const count = typeof args?.count === 'number' ? args.count : 1;

    // Handle typable commands (`:w`, `:q`, `:wq`, `:bc`, `:o`, etc.)
    if (command.startsWith('typable:')) {
      await this.executeTypableHostCommand(command.slice('typable:'.length), args ?? {});
      return;
    }

    switch (command) {
      // === Undo / Redo / History ===
      case 'undo':
      case 'earlier':
        for (let i = 0; i < count; i++) await vscode.commands.executeCommand('undo');
        return;
      case 'redo':
      case 'later':
        for (let i = 0; i < count; i++) await vscode.commands.executeCommand('redo');
        return;

      // === Comments & Formatting & Line Movement ===
      case 'toggle_comments':
        await vscode.commands.executeCommand('editor.action.commentLine');
        return;
      case 'toggle_block_comments':
        await vscode.commands.executeCommand('editor.action.blockComment');
        return;
      case 'format_selections':
        await vscode.commands.executeCommand('editor.action.formatSelection');
        return;
      case 'move_lines_up':
        for (let i = 0; i < count; i++) await vscode.commands.executeCommand('editor.action.moveLinesUpAction');
        return;
      case 'move_lines_down':
        for (let i = 0; i < count; i++) await vscode.commands.executeCommand('editor.action.moveLinesDownAction');
        return;

      // === Tree-sitter fallback via VS Code smartSelect ===
      case 'expand_selection':
        await vscode.commands.executeCommand('editor.action.smartSelect.expand');
        return;
      case 'shrink_selection':
        await vscode.commands.executeCommand('editor.action.smartSelect.shrink');
        return;

      // === Goto Mode LSP & Buffers ===
      case 'goto_definition':
        await vscode.commands.executeCommand('editor.action.revealDefinition');
        return;
      case 'goto_declaration':
        await vscode.commands.executeCommand('editor.action.revealDeclaration');
        return;
      case 'goto_type_definition':
        await vscode.commands.executeCommand('editor.action.goToTypeDefinition');
        return;
      case 'goto_reference':
        await vscode.commands.executeCommand('editor.action.goToReferences');
        return;
      case 'goto_implementation':
        await vscode.commands.executeCommand('editor.action.goToImplementation');
        return;
      case 'goto_last_modification':
        await vscode.commands.executeCommand('workbench.action.navigateToLastEditLocation');
        return;
      case 'goto_next_buffer':
        await vscode.commands.executeCommand('workbench.action.nextEditor');
        return;
      case 'goto_previous_buffer':
        await vscode.commands.executeCommand('workbench.action.previousEditor');
        return;
      case 'goto_last_accessed_file':
        if (this.previousEditorUri) {
          const doc = await vscode.workspace.openTextDocument(this.previousEditorUri);
          await vscode.window.showTextDocument(doc);
        } else {
          await vscode.commands.executeCommand('workbench.action.openPreviousRecentlyUsedEditorInGroup');
        }
        return;
      case 'goto_last_modified_file':
        if (this.lastModifiedDocumentUri) {
          const doc = await vscode.workspace.openTextDocument(this.lastModifiedDocumentUri);
          await vscode.window.showTextDocument(doc);
        }
        return;
      case 'goto_file':
        await this.openFileUnderCursor();
        return;

      // === Space Mode Pickers & LSP ===
      case 'file_picker':
      case 'file_picker_in_current_directory':
        await vscode.commands.executeCommand('workbench.action.quickOpen');
        return;
      case 'file_explorer':
        await vscode.commands.executeCommand('workbench.view.explorer');
        this.onSidebarStateChange?.(true);
        return;
      case 'file_explorer_in_current_buffer_directory':
        await vscode.commands.executeCommand('workbench.files.action.showActiveFileInExplorer');
        this.onSidebarStateChange?.(true);
        return;
      case 'buffer_picker':
        await vscode.commands.executeCommand('workbench.action.showAllEditors');
        return;
      case 'jumplist_picker':
        await this.openJumplistPicker();
        return;
      case 'symbol_picker':
        await vscode.commands.executeCommand('workbench.action.gotoSymbol');
        return;
      case 'workspace_symbol_picker':
        await vscode.commands.executeCommand('workbench.action.showAllSymbols');
        return;
      case 'diagnostics_picker':
      case 'workspace_diagnostics_picker':
        await vscode.commands.executeCommand('workbench.actions.view.problems');
        return;
      case 'changed_file_picker':
        await vscode.commands.executeCommand('workbench.view.scm');
        return;
      case 'code_action':
        await vscode.commands.executeCommand('editor.action.quickFix');
        return;
      case 'hover':
        await vscode.commands.executeCommand('editor.action.showHover');
        return;
      case 'rename_symbol':
        await vscode.commands.executeCommand('editor.action.rename');
        return;
      case 'select_references_to_symbol_under_cursor':
        await vscode.commands.executeCommand('editor.action.selectHighlights');
        return;
      case 'global_search':
        await vscode.commands.executeCommand('workbench.action.findInFiles');
        this.onSidebarStateChange?.(true);
        return;
      case 'debug_view':
        await vscode.commands.executeCommand('workbench.view.debug');
        this.onSidebarStateChange?.(true);
        return;
      case 'dap_toggle_breakpoint':
        await vscode.commands.executeCommand('editor.debug.action.toggleBreakpoint');
        return;
      case 'dap_continue':
        if (vscode.debug.activeDebugSession) {
          await vscode.commands.executeCommand('workbench.action.debug.continue');
        } else {
          await vscode.commands.executeCommand('workbench.action.debug.start');
        }
        return;
      case 'dap_step_in':
        await vscode.commands.executeCommand('workbench.action.debug.stepInto');
        return;
      case 'dap_step_over':
        await vscode.commands.executeCommand('workbench.action.debug.stepOver');
        return;
      case 'dap_step_out':
        await vscode.commands.executeCommand('workbench.action.debug.stepOut');
        return;
      case 'dap_stop':
        await vscode.commands.executeCommand('workbench.action.debug.stop');
        return;
      case 'dap_restart':
        await vscode.commands.executeCommand('workbench.action.debug.restart');
        return;
      case 'dap_variables':
        await vscode.commands.executeCommand('workbench.debug.action.focusVariablesView');
        return;
      case 'git_stage_hunk':
        await vscode.commands.executeCommand('git.stageSelectedRanges');
        return;
      case 'git_revert_hunk':
        await vscode.commands.executeCommand('git.revertSelectedRanges');
        return;
      case 'git_diff_hunk':
        await vscode.commands.executeCommand('editor.action.dirtydiff.next');
        return;
      case 'last_picker':
        await vscode.commands.executeCommand('workbench.action.quickOpen');
        return;
      case 'command_palette':
        await openHelixCommandPalette(this.engine);
        return;
      case 'vscode_command_palette':
        await vscode.commands.executeCommand('workbench.action.showCommands');
        return;

      // === Window Mode (Helix + vscode-helix tab/group extras!) ===
      case 'rotate_view':
        await vscode.commands.executeCommand('workbench.action.navigateEditorGroups');
        return;
      case 'vsplit':
        await vscode.commands.executeCommand('workbench.action.splitEditorRight');
        return;
      case 'hsplit':
        await vscode.commands.executeCommand('workbench.action.splitEditorDown');
        return;
      case 'jump_view_left':
        await vscode.commands.executeCommand('workbench.action.focusLeftGroup');
        return;
      case 'jump_view_right':
        await vscode.commands.executeCommand('workbench.action.focusRightGroup');
        return;
      case 'jump_view_down':
        await vscode.commands.executeCommand('workbench.action.focusBelowGroup');
        return;
      case 'jump_view_up':
        await vscode.commands.executeCommand('workbench.action.focusAboveGroup');
        return;
      case 'swap_view_left':
        await vscode.commands.executeCommand('workbench.action.moveActiveEditorGroupLeft');
        return;
      case 'swap_view_right':
        await vscode.commands.executeCommand('workbench.action.moveActiveEditorGroupRight');
        return;
      case 'swap_view_down':
        await vscode.commands.executeCommand('workbench.action.moveActiveEditorGroupDown');
        return;
      case 'swap_view_up':
        await vscode.commands.executeCommand('workbench.action.moveActiveEditorGroupUp');
        return;
      case 'wclose':
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        return;
      case 'wonly':
        await vscode.commands.executeCommand('workbench.action.closeOtherEditors');
        return;
      case 'goto_file_hsplit':
      case 'goto_file_vsplit':
        await vscode.commands.executeCommand('editor.action.revealDefinitionAside');
        return;
      case 'new_file':
        await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
        return;
      case 'toggle_sidebar':
        await vscode.commands.executeCommand('workbench.action.toggleSidebarVisibility');
        this.onSidebarStateChange?.('toggle');
        return;
      case 'move_editor_next_group':
        await vscode.commands.executeCommand('workbench.action.moveEditorToNextGroup');
        return;
      case 'move_editor_below_group':
        await vscode.commands.executeCommand('workbench.action.moveEditorToBelowGroup');
        return;
      case 'move_editor_prev_group':
        await vscode.commands.executeCommand('workbench.action.moveEditorToPreviousGroup');
        return;
      case 'move_editor_new_window':
        await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
        return;
      case 'rejoin_editor_main_window':
        await vscode.commands.executeCommand('workbench.action.restoreEditorsToMainWindow');
        return;

      // === Unimpaired Diagnostics & Git Hunks ===
      case 'goto_next_diag':
        await vscode.commands.executeCommand('editor.action.marker.next');
        return;
      case 'goto_prev_diag':
        await vscode.commands.executeCommand('editor.action.marker.prev');
        return;
      case 'goto_last_diag':
        await vscode.commands.executeCommand('editor.action.marker.nextInFiles');
        return;
      case 'goto_first_diag':
        await vscode.commands.executeCommand('editor.action.marker.prevInFiles');
        return;
      case 'goto_next_change':
      case 'goto_last_change':
        await vscode.commands.executeCommand('workbench.action.editor.nextChange');
        return;
      case 'goto_prev_change':
      case 'goto_first_change':
        await vscode.commands.executeCommand('workbench.action.editor.previousChange');
        return;
    }
  }

  private async executeTypableHostCommand(name: string, payload: Record<string, unknown>): Promise<void> {
    const cmdArgs = Array.isArray(payload.args) ? (payload.args as string[]) : [];
    const force = Boolean(payload.force);

    switch (name) {
      case 'write':
      case 'update': {
        if (cmdArgs[0] && this.editor) {
          const targetPath = this.resolveWorkspacePath(cmdArgs[0]);
          if (force) {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          }
          fs.writeFileSync(targetPath, this.editor.document.getText(), 'utf8');
          const doc = await vscode.workspace.openTextDocument(targetPath);
          await vscode.window.showTextDocument(doc);
        } else {
          await vscode.commands.executeCommand('workbench.action.files.save');
        }
        return;
      }
      case 'write-all':
        await vscode.commands.executeCommand('workbench.action.files.saveAll');
        return;
      case 'quit':
      case 'buffer-close':
        if (force) {
          await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        } else {
          await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        }
        return;
      case 'quit-all':
      case 'buffer-close-all':
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        return;
      case 'buffer-close-others':
        await vscode.commands.executeCommand('workbench.action.closeOtherEditors');
        return;
      case 'buffer-next':
        await vscode.commands.executeCommand('workbench.action.nextEditor');
        return;
      case 'buffer-previous':
        await vscode.commands.executeCommand('workbench.action.previousEditor');
        return;
      case 'write-quit':
      case 'write-buffer-close':
        await vscode.commands.executeCommand('workbench.action.files.save');
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        return;
      case 'write-quit-all':
        await vscode.commands.executeCommand('workbench.action.files.saveAll');
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        return;
      case 'open': {
        if (!cmdArgs[0]) {
          await vscode.commands.executeCommand('workbench.action.quickOpen');
          return;
        }
        for (const rawPattern of cmdArgs) {
          if (/[*?[\]{}]/.test(rawPattern)) {
            const matched = await vscode.workspace.findFiles(rawPattern, '**/node_modules/**', 50);
            if (matched.length === 0) {
              vscode.window.showWarningMessage(`Helix: No files matched glob "${rawPattern}"`);
              continue;
            }
            const toOpen =
              matched.length <= 10
                ? matched
                : await (async () => {
                    const picks = await vscode.window.showQuickPick(
                      matched.map((u) => ({
                        label: vscode.workspace.asRelativePath(u),
                        uri: u,
                      })),
                      {
                        canPickMany: true,
                        title: `Open files matching ${rawPattern} (${matched.length})`,
                      },
                    );
                    return picks ? picks.map((p) => p.uri) : [];
                  })();
            for (const uri of toOpen) {
              const doc = await vscode.workspace.openTextDocument(uri);
              await vscode.window.showTextDocument(doc, { preview: false });
            }
          } else {
            const target = this.resolveWorkspacePath(rawPattern);
            if (!fs.existsSync(target)) {
              fs.mkdirSync(path.dirname(target), { recursive: true });
              fs.writeFileSync(target, '', 'utf8');
            }
            const doc = await vscode.workspace.openTextDocument(target);
            await vscode.window.showTextDocument(doc, { preview: false });
          }
        }
        return;
      }
      case 'new':
        await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
        return;
      case 'vsplit':
        if (cmdArgs[0]) {
          const doc = await vscode.workspace.openTextDocument(this.resolveWorkspacePath(cmdArgs[0]));
          await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
        } else {
          await vscode.commands.executeCommand('workbench.action.splitEditorRight');
        }
        return;
      case 'hsplit':
        await vscode.commands.executeCommand('workbench.action.splitEditorDown');
        if (cmdArgs[0]) {
          const doc = await vscode.workspace.openTextDocument(this.resolveWorkspacePath(cmdArgs[0]));
          await vscode.window.showTextDocument(doc);
        }
        return;
      case 'format':
        await vscode.commands.executeCommand('editor.action.formatDocument');
        return;
      case 'indent-style': {
        if (!this.editor || !cmdArgs[0]) return;
        if (cmdArgs[0] === 't' || cmdArgs[0] === 'tab') {
          this.editor.options.insertSpaces = false;
        } else {
          const n = parseInt(cmdArgs[0], 10);
          if (Number.isFinite(n) && n >= 1 && n <= 16) {
            this.editor.options.insertSpaces = true;
            this.editor.options.tabSize = n;
          }
        }
        return;
      }
      case 'line-ending': {
        if (!this.editor || !cmdArgs[0]) return;
        const eol = cmdArgs[0].toLowerCase() === 'crlf' ? vscode.EndOfLine.CRLF : vscode.EndOfLine.LF;
        await this.editor.edit((b) => b.setEndOfLine(eol));
        return;
      }
      case 'set-language': {
        if (this.editor && cmdArgs[0]) {
          await vscode.languages.setTextDocumentLanguage(this.editor.document, cmdArgs[0]);
        }
        return;
      }
      case 'theme':
        if (cmdArgs[0]) {
          await vscode.workspace.getConfiguration('workbench').update('colorTheme', cmdArgs.join(' '), true);
        } else {
          await vscode.commands.executeCommand('workbench.action.selectTheme');
        }
        return;
      case 'earlier': {
        const n = parseInt(cmdArgs[0] ?? '1', 10) || 1;
        for (let i = 0; i < n; i++) await vscode.commands.executeCommand('undo');
        return;
      }
      case 'later': {
        const n = parseInt(cmdArgs[0] ?? '1', 10) || 1;
        for (let i = 0; i < n; i++) await vscode.commands.executeCommand('redo');
        return;
      }
      case 'reload':
      case 'reload-all':
        await vscode.commands.executeCommand('workbench.action.files.revert');
        return;
      case 'config-reload':
        await this.reloadConfigCallback();
        vscode.window.showInformationMessage('Helix: Configuration reloaded');
        return;
      case 'config-open': {
        const cfgPath = this.resolveConfigTomlPath();
        if (!fs.existsSync(cfgPath)) {
          fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
          fs.writeFileSync(cfgPath, '# Helix configuration\n[editor]\nline-number = "relative"\n', 'utf8');
        }
        const doc = await vscode.workspace.openTextDocument(cfgPath);
        await vscode.window.showTextDocument(doc);
        return;
      }
      case 'lsp-restart':
        await vscode.commands.executeCommand('workbench.action.restartExtensionHost');
        return;
    }
  }

  private async openJumplistPicker(): Promise<void> {
    const entries = this.engine.jumplist.list();
    if (entries.length === 0) {
      vscode.window.showInformationMessage('Helix: Jumplist is empty');
      return;
    }
    const items = entries
      .map((entry, idx) => ({
        label: path.basename(vscode.Uri.parse(entry.uri).fsPath || entry.uri),
        description: entry.linePreview ?? '',
        idx,
      }))
      .reverse();

    const picked = await vscode.window.showQuickPick(items, {
      title: 'Helix Jumplist (Space j)',
      placeHolder: 'Jump to saved selection checkpoint...',
    });
    if (picked) {
      const target = this.engine.jumplist.jumpToIndex(picked.idx);
      if (target) {
        await this.openLocation(target.uri, target.ranges, target.primaryIndex);
      }
    }
  }

  private async openFileUnderCursor(): Promise<void> {
    const editor = this.editor;
    if (!editor) return;
    const text = editor.document.getText(editor.selection).trim();
    if (text && !text.includes('\n')) {
      const candidate = this.resolveWorkspacePath(text);
      if (fs.existsSync(candidate)) {
        const doc = await vscode.workspace.openTextDocument(candidate);
        await vscode.window.showTextDocument(doc);
        return;
      }
    }
    await vscode.commands.executeCommand('editor.action.openLink');
  }

  private resolveWorkspacePath(relOrAbs: string): string {
    if (path.isAbsolute(relOrAbs)) return relOrAbs;
    if (relOrAbs.startsWith('~/')) return path.join(os.homedir(), relOrAbs.slice(2));
    const base =
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      (this.editor ? path.dirname(this.editor.document.uri.fsPath) : process.cwd());
    return path.resolve(base, relOrAbs);
  }

  resolveConfigTomlPath(): string {
    const custom = vscode.workspace.getConfiguration('helix').get<string>('configTomlPath', '').trim();
    if (custom) {
      return custom.startsWith('~/') ? path.join(os.homedir(), custom.slice(2)) : custom;
    }
    return path.join(os.homedir(), '.config', 'helix', 'config.toml');
  }
}
