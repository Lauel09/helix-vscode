import * as vscode from 'vscode';
import { BaseMode, HelixRange, MinorMode, StatusInfo } from '../core/types';
import { rangeFrom, rangeTo } from '../core/selection';
import { resolveThemeAccentLineNumberColor } from './theme';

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
  private readonly diagBar: vscode.StatusBarItem;
  private yankDecoration: vscode.TextEditorDecorationType;
  private secondarySelectionDecoration: vscode.TextEditorDecorationType;
  private searchPreviewDecoration: vscode.TextEditorDecorationType;
  private cursorLineDecoration: vscode.TextEditorDecorationType;
  private diagDecorations: Record<vscode.DiagnosticSeverity, vscode.TextEditorDecorationType>;
  private hintTimer: NodeJS.Timeout | undefined;
  private messageTimer: NodeJS.Timeout | undefined;

  constructor() {
    this.modeBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.modeBar.command = 'helix.showKeyHints';
    this.modeBar.tooltip = 'Helix Editor — Click to open keymap cheatsheet';
    this.modeBar.show();

    this.hintBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    this.hintBar.hide();

    this.diagBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    this.diagBar.command = 'editor.action.quickFix';
    this.diagBar.hide();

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
    this.cursorLineDecoration = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: new vscode.ThemeColor('helix.cursorLineBackground'),
    });
    this.diagDecorations = {
      [vscode.DiagnosticSeverity.Error]: vscode.window.createTextEditorDecorationType({
        after: {
          color: new vscode.ThemeColor('editorError.foreground'),
          fontStyle: 'italic',
          margin: '0 0 0 2.5ch',
        },
      }),
      [vscode.DiagnosticSeverity.Warning]: vscode.window.createTextEditorDecorationType({
        after: {
          color: new vscode.ThemeColor('editorWarning.foreground'),
          fontStyle: 'italic',
          margin: '0 0 0 2.5ch',
        },
      }),
      [vscode.DiagnosticSeverity.Information]: vscode.window.createTextEditorDecorationType({
        after: {
          color: new vscode.ThemeColor('editorInfo.foreground'),
          fontStyle: 'italic',
          margin: '0 0 0 2.5ch',
        },
      }),
      [vscode.DiagnosticSeverity.Hint]: vscode.window.createTextEditorDecorationType({
        after: {
          color: new vscode.ThemeColor('editorHint.foreground'),
          fontStyle: 'italic',
          margin: '0 0 0 2.5ch',
        },
      }),
    };
  }

  updateDiagnostics(editor: vscode.TextEditor | undefined, disabled: boolean): void {
    if (!editor) {
      this.diagBar.hide();
      return;
    }

    const clearAll = () => {
      for (const dec of Object.values(this.diagDecorations)) {
        editor.setDecorations(dec, []);
      }
      this.diagBar.hide();
    };

    const cfg = vscode.workspace.getConfiguration('helix');
    const displayMode = cfg.get<'cursor-line' | 'all-lines' | 'top-right' | 'off'>('inlineDiagnostics', 'cursor-line');
    if (disabled || displayMode === 'off') {
      clearAll();
      return;
    }

    const minSevStr = cfg.get<'error' | 'warning' | 'info' | 'hint'>('inlineDiagnosticsMinSeverity', 'hint');
    const maxSevNum: number =
      minSevStr === 'error'
        ? vscode.DiagnosticSeverity.Error
        : minSevStr === 'warning'
          ? vscode.DiagnosticSeverity.Warning
          : minSevStr === 'info'
            ? vscode.DiagnosticSeverity.Information
            : vscode.DiagnosticSeverity.Hint;

    const allDiags = vscode.languages
      .getDiagnostics(editor.document.uri)
      .filter((d) => d.severity <= maxSevNum);

    if (allDiags.length === 0) {
      clearAll();
      return;
    }

    // Group diagnostics by start line, keeping most severe first
    const byLine = new Map<number, vscode.Diagnostic[]>();
    for (const d of allDiags) {
      const line = d.range.start.line;
      const list = byLine.get(line);
      if (list) list.push(d);
      else byLine.set(line, [d]);
    }
    for (const list of byLine.values()) {
      list.sort((a, b) => a.severity - b.severity);
    }

    const formatMsg = (list: vscode.Diagnostic[], prefix = ''): string => {
      const top = list[0];
      const flat = top.message
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join('  ·  ');
      const extra = list.length > 1 ? ` (+${list.length - 1})` : '';
      const raw = `${prefix}${flat}${extra}`;
      return raw.length > 120 ? raw.slice(0, 119) + '…' : raw;
    };

    const sevBullet = (sev: vscode.DiagnosticSeverity): string => {
      switch (sev) {
        case vscode.DiagnosticSeverity.Error:
          return '● ';
        case vscode.DiagnosticSeverity.Warning:
          return '▲ ';
        case vscode.DiagnosticSeverity.Information:
          return '◆ ';
        default:
          return '○ ';
      }
    };

    const buckets: Record<vscode.DiagnosticSeverity, vscode.DecorationOptions[]> = {
      [vscode.DiagnosticSeverity.Error]: [],
      [vscode.DiagnosticSeverity.Warning]: [],
      [vscode.DiagnosticSeverity.Information]: [],
      [vscode.DiagnosticSeverity.Hint]: [],
    };

    const effectiveLine = (sel: vscode.Selection): number => {
      if (!sel.isEmpty && sel.active.isEqual(sel.end) && sel.active.character === 0 && sel.active.line > 0) {
        return sel.active.line - 1;
      }
      return sel.active.line;
    };

    const cursorLine = effectiveLine(editor.selection);
    const cursorLineDiags = byLine.get(cursorLine);

    if (displayMode === 'all-lines') {
      for (const [line, list] of byLine.entries()) {
        if (line >= editor.document.lineCount) continue;
        const endCol = editor.document.lineAt(line).text.length;
        const sev = list[0].severity;
        buckets[sev].push({
          range: new vscode.Range(line, endCol, line, endCol),
          renderOptions: {
            after: {
              contentText: formatMsg(list, sevBullet(sev)),
            },
          },
        });
      }
    } else if (displayMode === 'top-right') {
      if (cursorLineDiags && cursorLineDiags.length > 0) {
        const topLine = editor.visibleRanges[0]?.start.line ?? cursorLine;
        if (topLine < editor.document.lineCount) {
          const endCol = editor.document.lineAt(topLine).text.length;
          const sev = cursorLineDiags[0].severity;
          buckets[sev].push({
            range: new vscode.Range(topLine, endCol, topLine, endCol),
            renderOptions: {
              after: {
                contentText: formatMsg(cursorLineDiags, `${sevBullet(sev)}[L${cursorLine + 1}] `),
              },
            },
          });
        }
      }
    } else {
      // 'cursor-line' (Helix modern inline-diagnostics)
      const cursorLines = new Set(editor.selections.map(effectiveLine));
      for (const line of cursorLines) {
        const list = byLine.get(line);
        if (!list || list.length === 0 || line >= editor.document.lineCount) continue;
        const endCol = editor.document.lineAt(line).text.length;
        const sev = list[0].severity;
        buckets[sev].push({
          range: new vscode.Range(line, endCol, line, endCol),
          renderOptions: {
            after: {
              contentText: formatMsg(list, sevBullet(sev)),
            },
          },
        });
      }
    }

    for (const sev of [
      vscode.DiagnosticSeverity.Error,
      vscode.DiagnosticSeverity.Warning,
      vscode.DiagnosticSeverity.Information,
      vscode.DiagnosticSeverity.Hint,
    ]) {
      editor.setDecorations(this.diagDecorations[sev], buckets[sev]);
    }

    // Hide the bottom-right status bar diagnostic whenever the error is already
    // rendered inline on screen right next to the code (avoid redundant clutter).
    const cursorLineVisible =
      displayMode === 'top-right' ||
      editor.visibleRanges.some((r) => cursorLine >= r.start.line && cursorLine <= r.end.line);
    const renderedInlineOnScreen =
      Boolean(cursorLineDiags && cursorLineDiags.length > 0) &&
      cursorLine < editor.document.lineCount &&
      cursorLineVisible;

    if (cursorLineDiags && cursorLineDiags.length > 0 && !renderedInlineOnScreen) {
      const top = cursorLineDiags[0];
      const icon =
        top.severity === vscode.DiagnosticSeverity.Error
          ? '$(error)'
          : top.severity === vscode.DiagnosticSeverity.Warning
            ? '$(warning)'
            : '$(info)';
      const summary = formatMsg(cursorLineDiags);
      this.diagBar.text = `${icon} ${summary.length > 80 ? summary.slice(0, 79) + '…' : summary}`;
      this.diagBar.tooltip = cursorLineDiags.map((d) => `${d.source ? `[${d.source}] ` : ''}${d.message}`).join('\n\n');
      this.diagBar.color = undefined;
      this.diagBar.show();
    } else {
      this.diagBar.hide();
    }
  }

  async applyActiveLineNumberColor(disabled: boolean): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('helix');
    const setting = disabled ? '' : cfg.get<string>('activeLineNumberColor', 'auto').trim();
    const desired =
      !setting
        ? ''
        : setting.toLowerCase() === 'auto'
          ? resolveThemeAccentLineNumberColor() ?? ''
          : setting;

    const wbCfg = vscode.workspace.getConfiguration('workbench');
    const current = { ...(wbCfg.get<Record<string, unknown>>('colorCustomizations') ?? {}) };

    if (desired) {
      if (current['editorLineNumber.activeForeground'] === desired) return;
      current['editorLineNumber.activeForeground'] = desired;
      await wbCfg.update('colorCustomizations', current, vscode.ConfigurationTarget.Global);
    } else if ('editorLineNumber.activeForeground' in current) {
      delete current['editorLineNumber.activeForeground'];
      await wbCfg.update('colorCustomizations', current, vscode.ConfigurationTarget.Global);
    }
  }

  updateCursorLineHighlight(editor: vscode.TextEditor | undefined, disabled: boolean): void {
    if (!editor) return;
    const cfg = vscode.workspace.getConfiguration('helix');
    if (disabled || !cfg.get<boolean>('highlightCursorLine', true)) {
      editor.setDecorations(this.cursorLineDecoration, []);
      return;
    }
    const seen = new Set<number>();
    const lineRanges: vscode.Range[] = [];
    for (const sel of editor.selections) {
      // Don't paint cursor-line wash over active multi-char/line selections —
      // extension backgrounds render above editor.selectionBackground and also
      // land one line below on newline-terminated `x` selections.
      if (!sel.isEmpty) continue;
      const line = sel.active.line;
      if (seen.has(line)) continue;
      seen.add(line);
      lineRanges.push(new vscode.Range(line, 0, line, 0));
    }
    editor.setDecorations(this.cursorLineDecoration, lineRanges);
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
    this.diagBar.dispose();
    this.yankDecoration.dispose();
    this.secondarySelectionDecoration.dispose();
    this.searchPreviewDecoration.dispose();
    this.cursorLineDecoration.dispose();
    for (const dec of Object.values(this.diagDecorations)) {
      dec.dispose();
    }
  }
}
