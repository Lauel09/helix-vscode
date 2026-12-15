import * as vscode from 'vscode';
import { BaseMode, HelixRange, MinorMode, StatusInfo } from '../core/types';
import { rangeFrom, rangeTo } from '../core/selection';

const CURSOR_STYLE_MAP: Record<string, vscode.TextEditorCursorStyle> = {
  block: vscode.TextEditorCursorStyle.Block,
  line: vscode.TextEditorCursorStyle.Line,
  underline: vscode.TextEditorCursorStyle.Underline,
  'block-outline': vscode.TextEditorCursorStyle.BlockOutline,
  'line-thin': vscode.TextEditorCursorStyle.LineThin,
  'underline-thin': vscode.TextEditorCursorStyle.UnderlineThin,
};

const MINOR_MODE_LABELS: Record<Exclude<MinorMode, null>, string> = {
  goto: 'GOTO',
  match: 'MATCH',
  space: 'SPACE',
  view: 'VIEW',
  view_sticky: 'VIEW (STICKY)',
  window: 'WINDOW',
  window_move: 'WIN MOVE',
  unimpaired_prev: '[ PREV',
  unimpaired_next: '] NEXT',
  register: 'REG "',
  replace_char: 'REPLACE',
  find_next: 'FIND →',
  find_prev: 'FIND ←',
  till_next: 'TILL →',
  till_prev: 'TILL ←',
  surround_add: 'SURROUND +',
  surround_delete: 'SURROUND -',
  surround_replace_from: 'SURROUND ~',
  surround_replace_to: 'SURROUND →',
  textobject_inner: 'INNER OBJ',
  textobject_around: 'AROUND OBJ',
};

/**
 * Helix visual UI inside VS Code:
 * - Left mode/status pill (mode, minor mode, count, register, macro REC, multi-selection counter)
 * - Live non-blocking which-key hint bar for minor modes
 * - Distinct cursor shapes per mode
 * - Yank highlight flash decoration
 * - Secondary selection highlight decoration (so primary selection always stands out)
 * - Automatic relative/absolute line number switching
 */
export class HelixUI implements vscode.Disposable {
  private readonly modeBar: vscode.StatusBarItem;
  private readonly hintBar: vscode.StatusBarItem;
  private yankDecoration: vscode.TextEditorDecorationType;
  private secondarySelectionDecoration: vscode.TextEditorDecorationType;
  private searchPreviewDecoration: vscode.TextEditorDecorationType;
  private hintTimer: NodeJS.Timeout | undefined;
  private messageTimer: NodeJS.Timeout | undefined;

  constructor() {
    this.modeBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.modeBar.command = 'helix.showKeyHints';
    this.modeBar.tooltip = 'Helix Editor — Click to open keymap cheatsheet';
    this.modeBar.show();

    this.hintBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    this.hintBar.hide();

    const cfg = vscode.workspace.getConfiguration('helix');
    const customYank = cfg.get<string>('yankHighlightColor', '').trim();
    const customSec = cfg.get<string>('secondarySelectionColor', '').trim();
    this.yankDecoration = vscode.window.createTextEditorDecorationType({
      backgroundColor:
        customYank && customYank !== 'rgba(248, 243, 171, 0.45)'
          ? customYank
          : new vscode.ThemeColor('helix.yankHighlightBackground'),
      borderRadius: '2px',
    });
    this.secondarySelectionDecoration = vscode.window.createTextEditorDecorationType({
      backgroundColor:
        customSec && customSec !== 'rgba(130, 170, 255, 0.25)'
          ? customSec
          : new vscode.ThemeColor('helix.secondarySelectionBackground'),
      border: '1px solid',
      borderColor: new vscode.ThemeColor('helix.secondarySelectionBorder'),
      borderRadius: '2px',
    });
    this.searchPreviewDecoration = vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor('helix.searchPreviewBackground'),
      border: '1px solid',
      borderColor: new vscode.ThemeColor('helix.searchPreviewBorder'),
      borderRadius: '2px',
    });
  }

  refreshDecorationsFromSettings(): void {
    const cfg = vscode.workspace.getConfiguration('helix');
    const customYank = cfg.get<string>('yankHighlightColor', '').trim();
    const customSec = cfg.get<string>('secondarySelectionColor', '').trim();
    this.yankDecoration.dispose();
    this.secondarySelectionDecoration.dispose();
    this.yankDecoration = vscode.window.createTextEditorDecorationType({
      backgroundColor:
        customYank && customYank !== 'rgba(248, 243, 171, 0.45)'
          ? customYank
          : new vscode.ThemeColor('helix.yankHighlightBackground'),
      borderRadius: '2px',
    });
    this.secondarySelectionDecoration = vscode.window.createTextEditorDecorationType({
      backgroundColor:
        customSec && customSec !== 'rgba(130, 170, 255, 0.25)'
          ? customSec
          : new vscode.ThemeColor('helix.secondarySelectionBackground'),
      border: '1px solid',
      borderColor: new vscode.ThemeColor('helix.secondarySelectionBorder'),
      borderRadius: '2px',
    });
  }

  updateStatus(status: StatusInfo, disabled: boolean): void {
    if (disabled) {
      this.modeBar.text = '$(circle-slash) HELIX OFF';
      this.modeBar.backgroundColor = undefined;
      this.hintBar.hide();
      return;
    }

    const badge = status.mode === 'normal' ? 'NOR' : status.mode === 'insert' ? 'INS' : 'SEL';
    const parts: string[] = [badge];

    if (status.minorMode) {
      parts.push(`[${MINOR_MODE_LABELS[status.minorMode]}]`);
    }
    if (status.recordingMacro) {
      parts.push(`$(record) REC ${status.recordingMacro}`);
    }
    if (status.selectedRegister) {
      parts.push(`"${status.selectedRegister}`);
    }
    if (status.count !== null) {
      parts.push(`${status.count}`);
    }
    if (status.pendingKeys.length > 0 && !status.minorMode) {
      parts.push(status.pendingKeys.join(''));
    }
    if (status.selectionCount > 1) {
      parts.push(`${status.primarySelectionIndex + 1}/${status.selectionCount} sels`);
    }
    if (status.message) {
      parts.push(`— ${status.message}`);
    }

    this.modeBar.text = `$(symbol-event) ${parts.join(' ')}`;

    if (status.recordingMacro || status.messageSeverity === 'error') {
      this.modeBar.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
      this.modeBar.color = new vscode.ThemeColor('statusBarItem.errorForeground');
    } else if (status.messageSeverity === 'warning') {
      this.modeBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      this.modeBar.color = new vscode.ThemeColor('statusBarItem.warningForeground');
    } else if (status.mode === 'select') {
      this.modeBar.backgroundColor = new vscode.ThemeColor('helix.selectModeBackground');
      this.modeBar.color = new vscode.ThemeColor('helix.selectModeForeground');
    } else if (status.mode === 'insert') {
      this.modeBar.backgroundColor = new vscode.ThemeColor('helix.insertModeBackground');
      this.modeBar.color = new vscode.ThemeColor('helix.insertModeForeground');
    } else {
      this.modeBar.backgroundColor = new vscode.ThemeColor('helix.normalModeBackground');
      this.modeBar.color = new vscode.ThemeColor('helix.normalModeForeground');
    }

    // Update live which-key hints for minor modes
    if (this.hintTimer) {
      clearTimeout(this.hintTimer);
      this.hintTimer = undefined;
    }

    const cfg = vscode.workspace.getConfiguration('helix');
    const showHints = cfg.get<boolean>('showWhichKey', true);
    const delayMs = cfg.get<number>('whichKeyDelayMs', 200);

    if (showHints && status.hints.length > 0) {
      const renderHints = () => {
        const compact = status.hints
          .slice(0, 10)
          .map((h) => `[${h.key}] ${h.label}`)
          .join('  ');
        this.hintBar.text = compact;
        this.hintBar.tooltip = status.hints.map((h) => `${h.key}: ${h.label}`).join('\n');
        this.hintBar.show();
      };
      if (delayMs <= 0) {
        renderHints();
      } else {
        this.hintTimer = setTimeout(renderHints, delayMs);
      }
    } else {
      this.hintBar.hide();
    }

    if (this.messageTimer) {
      clearTimeout(this.messageTimer);
      this.messageTimer = undefined;
    }
  }

  applyEditorAppearance(
    editor: vscode.TextEditor | undefined,
    mode: BaseMode,
    lineNumberSetting: 'unchanged' | 'absolute' | 'relative',
    disabled: boolean,
  ): void {
    if (!editor) return;
    if (disabled) {
      editor.options.cursorStyle = vscode.TextEditorCursorStyle.Line;
      return;
    }

    const cfg = vscode.workspace.getConfiguration('helix');
    const shapeName = cfg.get<string>(
      `cursorShape.${mode}`,
      mode === 'normal' ? 'block' : mode === 'insert' ? 'line' : 'underline',
    );
    editor.options.cursorStyle = CURSOR_STYLE_MAP[shapeName] ?? vscode.TextEditorCursorStyle.Block;

    if (lineNumberSetting === 'relative') {
      editor.options.lineNumbers =
        mode === 'insert' ? vscode.TextEditorLineNumbersStyle.On : vscode.TextEditorLineNumbersStyle.Relative;
    } else if (lineNumberSetting === 'absolute') {
      editor.options.lineNumbers = vscode.TextEditorLineNumbersStyle.On;
    }
  }

  updateSecondarySelections(
    editor: vscode.TextEditor | undefined,
    ranges: HelixRange[],
    primaryIndex: number,
  ): void {
    if (!editor) return;
    if (ranges.length <= 1) {
      editor.setDecorations(this.secondarySelectionDecoration, []);
      return;
    }
    const secRanges: vscode.Range[] = [];
    for (let i = 0; i < ranges.length; i++) {
      if (i === primaryIndex) continue;
      const start = editor.document.positionAt(rangeFrom(ranges[i]));
      const end = editor.document.positionAt(rangeTo(ranges[i]));
      secRanges.push(new vscode.Range(start, end));
    }
    editor.setDecorations(this.secondarySelectionDecoration, secRanges);
  }

  flashRanges(editor: vscode.TextEditor | undefined, ranges: { start: number; end: number }[]): void {
    if (!editor || ranges.length === 0) return;
    const vsRanges = ranges.map(
      (r) => new vscode.Range(editor.document.positionAt(r.start), editor.document.positionAt(r.end)),
    );
    editor.setDecorations(this.yankDecoration, vsRanges);
    setTimeout(() => {
      editor.setDecorations(this.yankDecoration, []);
    }, 180);
  }

  setSearchPreview(editor: vscode.TextEditor | undefined, matches: { start: number; end: number }[]): void {
    if (!editor) return;
    const vsRanges = matches
      .slice(0, 500)
      .map((m) => new vscode.Range(editor.document.positionAt(m.start), editor.document.positionAt(m.end)));
    editor.setDecorations(this.searchPreviewDecoration, vsRanges);
  }

  clearSearchPreview(editor: vscode.TextEditor | undefined): void {
    if (!editor) return;
    editor.setDecorations(this.searchPreviewDecoration, []);
  }

  dispose(): void {
    if (this.hintTimer) clearTimeout(this.hintTimer);
    if (this.messageTimer) clearTimeout(this.messageTimer);
    this.modeBar.dispose();
    this.hintBar.dispose();
    this.yankDecoration.dispose();
    this.secondarySelectionDecoration.dispose();
    this.searchPreviewDecoration.dispose();
  }
}
