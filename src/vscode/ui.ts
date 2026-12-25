import * as vscode from 'vscode';
import { BaseMode, HelixConfig, HelixRange, JumpLabelTarget, MinorMode, StatusInfo } from '../core/types';
import { resolveLanguageConfig } from '../core/config';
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
  goto_word: 'JUMP',
  debug: 'DEBUG',
  git_hunk: 'GIT HUNK',
  insert_register: 'INSERT REG "',
};

const ALL_SEVERITIES: readonly vscode.DiagnosticSeverity[] = [
  vscode.DiagnosticSeverity.Error,
  vscode.DiagnosticSeverity.Warning,
  vscode.DiagnosticSeverity.Information,
  vscode.DiagnosticSeverity.Hint,
];

// Reusable ThemeColor singletons (zero per-keypress allocations)
const THEME_COLORS = {
  errorBg: new vscode.ThemeColor('statusBarItem.errorBackground'),
  errorFg: new vscode.ThemeColor('statusBarItem.errorForeground'),
  warningBg: new vscode.ThemeColor('statusBarItem.warningBackground'),
  warningFg: new vscode.ThemeColor('statusBarItem.warningForeground'),
  selectBg: new vscode.ThemeColor('helix.selectModeBackground'),
  selectFg: new vscode.ThemeColor('helix.selectModeForeground'),
  insertBg: new vscode.ThemeColor('helix.insertModeBackground'),
  insertFg: new vscode.ThemeColor('helix.insertModeForeground'),
  normalBg: new vscode.ThemeColor('helix.normalModeBackground'),
  normalFg: new vscode.ThemeColor('helix.normalModeForeground'),
};

const SAVED_SMOOTH_CARET_KEY = 'helix.savedSmoothCaretAnimation';
const SAVED_EDIT_CONTEXT_KEY = 'helix.savedEditContext';
const SAVED_SELECTION_HIGHLIGHT_KEY = 'helix.savedSelectionHighlight';

type DiagDisplayMode = 'cursor-line' | 'all-lines' | 'top-right' | 'off';

interface CachedUISettings {
  highlightCursorLine: boolean;
  smoothCursor: boolean;
  disableEditContext: boolean;
  disableSelectionHighlight: boolean;
  inlineDiagnostics: DiagDisplayMode;
  inlineDiagnosticsMaxSev: number;
  showWhichKey: boolean;
  whichKeyDelayMs: number;
  cursorShapes: Record<BaseMode, vscode.TextEditorCursorStyle>;
}

interface CachedUriDiags {
  version: number;
  byLine: Map<number, vscode.Diagnostic[]>;
}

function effectiveLine(sel: vscode.Selection): number {
  if (!sel.isEmpty && sel.active.isEqual(sel.end) && sel.active.character === 0 && sel.active.line > 0) {
    return sel.active.line - 1;
  }
  return sel.active.line;
}

function sevBullet(sev: vscode.DiagnosticSeverity): string {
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
}

function formatDiagMsg(list: vscode.Diagnostic[], prefix = ''): string {
  const top = list[0];
  const flat = top.message
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join('  ·  ');
  const extra = list.length > 1 ? ` (+${list.length - 1})` : '';
  const raw = `${prefix}${flat}${extra}`;
  return raw.length > 120 ? raw.slice(0, 119) + '…' : raw;
}

/**
 * Helix visual UI inside VS Code — heavily optimized with:
 * - Cached configuration (0 `workspace.getConfiguration` calls on the keypress hot path)
 * - Pre-indexed & sorted per-URI diagnostics (O(1) lookup on cursor movement)
 * - Diffed IPC boundaries for status bar, editor options, cursor-line, secondary selections, and diagnostics
 * - Reversible smooth-cursor integration (`helix.smoothCursor`)
 */
export class HelixUI implements vscode.Disposable {
  private readonly modeBar: vscode.StatusBarItem;
  private readonly hintBar: vscode.StatusBarItem;
  private readonly diagBar: vscode.StatusBarItem;
  private yankDecoration: vscode.TextEditorDecorationType;
  private secondarySelectionDecoration: vscode.TextEditorDecorationType;
  private searchPreviewDecoration: vscode.TextEditorDecorationType;
  private jumpLabelDecoration: vscode.TextEditorDecorationType;
  private cursorLineDecoration: vscode.TextEditorDecorationType;
  private diagDecorations: Record<vscode.DiagnosticSeverity, vscode.TextEditorDecorationType>;
  private hintTimer: NodeJS.Timeout | undefined;
  private messageTimer: NodeJS.Timeout | undefined;
  private yankTimer: NodeJS.Timeout | undefined;

  private settings!: CachedUISettings;

  // Per-URI pre-indexed diagnostics cache
  private diagCache = new Map<string, CachedUriDiags>();
  private diagVersionCounter = 0;

  // Diff caches to eliminate redundant VS Code IPC writes
  private lastModeBarText = '';
  private lastModeBarTone = '';
  private hintBarVisible = false;
  private lastHintText = '';
  private diagBarVisible = false;
  private lastDiagBarText = '';
  private lastDiagBarTooltip = '';

  private lastAppearanceEditor: vscode.TextEditor | undefined;
  private lastCursorStyle: vscode.TextEditorCursorStyle | undefined;
  private lastLineNumbers: vscode.TextEditorLineNumbersStyle | undefined;

  private lastCursorLineEditor: vscode.TextEditor | undefined;
  private lastCursorLineKey = '';

  private lastSecondaryEditor: vscode.TextEditor | undefined;
  private lastSecondaryKey = '';

  private lastDiagEditor: vscode.TextEditor | undefined;
  private lastDiagKey = '';
  private diagBucketNonEmpty: Record<vscode.DiagnosticSeverity, boolean> = {
    [vscode.DiagnosticSeverity.Error]: false,
    [vscode.DiagnosticSeverity.Warning]: false,
    [vscode.DiagnosticSeverity.Information]: false,
    [vscode.DiagnosticSeverity.Hint]: false,
  };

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
    this.loadCachedSettings(cfg);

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
    this.jumpLabelDecoration = vscode.window.createTextEditorDecorationType({});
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

  private loadCachedSettings(cfg: vscode.WorkspaceConfiguration): void {
    const minSevStr = cfg.get<'error' | 'warning' | 'info' | 'hint'>('inlineDiagnosticsMinSeverity', 'hint');
    const maxSevNum =
      minSevStr === 'error'
        ? vscode.DiagnosticSeverity.Error
        : minSevStr === 'warning'
          ? vscode.DiagnosticSeverity.Warning
          : minSevStr === 'info'
            ? vscode.DiagnosticSeverity.Information
            : vscode.DiagnosticSeverity.Hint;

    const prevMaxSev = this.settings?.inlineDiagnosticsMaxSev;
    this.settings = {
      highlightCursorLine: cfg.get<boolean>('highlightCursorLine', true),
      smoothCursor: cfg.get<boolean>('smoothCursor', true),
      disableEditContext: cfg.get<boolean>('disableEditContext', true),
      disableSelectionHighlight: cfg.get<boolean>('disableSelectionHighlight', true),
      inlineDiagnostics: cfg.get<DiagDisplayMode>('inlineDiagnostics', 'cursor-line'),
      inlineDiagnosticsMaxSev: maxSevNum,
      showWhichKey: cfg.get<boolean>('showWhichKey', true),
      whichKeyDelayMs: cfg.get<number>('whichKeyDelayMs', 0),
      cursorShapes: {
        normal: CURSOR_STYLE_MAP[cfg.get<string>('cursorShape.normal', 'block')] ?? vscode.TextEditorCursorStyle.Block,
        insert: CURSOR_STYLE_MAP[cfg.get<string>('cursorShape.insert', 'line')] ?? vscode.TextEditorCursorStyle.Line,
        select:
          CURSOR_STYLE_MAP[cfg.get<string>('cursorShape.select', 'underline')] ?? vscode.TextEditorCursorStyle.Underline,
      },
    };
    if (prevMaxSev !== undefined && prevMaxSev !== maxSevNum) {
      this.diagCache.clear();
    }
  }

  invalidateDiagnosticsForUri(uriStr: string): void {
    this.diagCache.delete(uriStr);
    if (this.lastDiagEditor?.document.uri.toString() === uriStr) {
      this.lastDiagKey = '';
    }
  }

  private getDiagnosticsByLine(uri: vscode.Uri): CachedUriDiags {
    const key = uri.toString();
    const existing = this.diagCache.get(key);
    if (existing) return existing;

    const maxSevNum = this.settings.inlineDiagnosticsMaxSev;
    const raw = vscode.languages.getDiagnostics(uri);
    const byLine = new Map<number, vscode.Diagnostic[]>();
    for (let i = 0; i < raw.length; i++) {
      const d = raw[i];
      if (d.severity > maxSevNum) continue;
      const line = d.range.start.line;
      const list = byLine.get(line);
      if (list) list.push(d);
      else byLine.set(line, [d]);
    }
    for (const list of byLine.values()) {
      if (list.length > 1) {
        list.sort((a, b) => a.severity - b.severity);
      }
    }

    const entry: CachedUriDiags = { version: ++this.diagVersionCounter, byLine };
    this.diagCache.set(key, entry);
    return entry;
  }

  private hideDiagBar(): void {
    if (this.diagBarVisible) {
      this.diagBar.hide();
      this.diagBarVisible = false;
    }
  }

  private clearAllDiagDecorations(editor: vscode.TextEditor): void {
    const isSameEditor = this.lastDiagEditor === editor;
    for (const sev of ALL_SEVERITIES) {
      if (!isSameEditor || this.diagBucketNonEmpty[sev]) {
        editor.setDecorations(this.diagDecorations[sev], []);
        this.diagBucketNonEmpty[sev] = false;
      }
    }
    this.hideDiagBar();
  }

  updateDiagnostics(editor: vscode.TextEditor | undefined, disabled: boolean): void {
    if (!editor) {
      this.hideDiagBar();
      this.lastDiagEditor = undefined;
      this.lastDiagKey = '';
      return;
    }

    const displayMode = this.settings.inlineDiagnostics;
    if (disabled || displayMode === 'off') {
      const offKey = 'off';
      if (this.lastDiagEditor === editor && this.lastDiagKey === offKey) return;
      this.clearAllDiagDecorations(editor);
      this.lastDiagEditor = editor;
      this.lastDiagKey = offKey;
      return;
    }

    const { version, byLine } = this.getDiagnosticsByLine(editor.document.uri);
    if (byLine.size === 0) {
      const emptyKey = `empty:${version}`;
      if (this.lastDiagEditor === editor && this.lastDiagKey === emptyKey) return;
      this.clearAllDiagDecorations(editor);
      this.lastDiagEditor = editor;
      this.lastDiagKey = emptyKey;
      return;
    }

    const cursorLine = effectiveLine(editor.selection);
    const topLine = editor.visibleRanges[0]?.start.line ?? cursorLine;
    const cursorLineVisible =
      displayMode === 'top-right' ||
      editor.visibleRanges.some((r) => cursorLine >= r.start.line && cursorLine <= r.end.line);

    // Build a compact render key so unchanged cursor/viewport state performs 0 decoration IPCs
    let renderKey: string;
    let cursorLinesSet: Set<number> | undefined;
    if (displayMode === 'all-lines') {
      renderKey = `all:${version}:${cursorLine}:${cursorLineVisible ? 1 : 0}`;
    } else if (displayMode === 'top-right') {
      const hasDiag = byLine.has(cursorLine);
      renderKey = hasDiag ? `tr:${version}:${cursorLine}:${topLine}` : `tr:${version}:none`;
    } else {
      if (editor.selections.length === 1) {
        const hasDiag = byLine.has(cursorLine);
        renderKey = hasDiag ? `cl:${version}:${cursorLine}:${cursorLineVisible ? 1 : 0}` : `cl:${version}:none`;
      } else {
        cursorLinesSet = new Set<number>();
        const activeDiagLines: number[] = [];
        for (const sel of editor.selections) {
          const line = effectiveLine(sel);
          if (!cursorLinesSet.has(line)) {
            cursorLinesSet.add(line);
            if (byLine.has(line)) activeDiagLines.push(line);
          }
        }
        renderKey =
          activeDiagLines.length > 0
            ? `clm:${version}:${activeDiagLines.join(',')}:${cursorLine}:${cursorLineVisible ? 1 : 0}`
            : `cl:${version}:none`;
      }
    }

    if (this.lastDiagEditor === editor && this.lastDiagKey === renderKey) {
      return;
    }

    const isSameEditor = this.lastDiagEditor === editor;
    this.lastDiagEditor = editor;
    this.lastDiagKey = renderKey;

    const buckets: Record<vscode.DiagnosticSeverity, vscode.DecorationOptions[]> = {
      [vscode.DiagnosticSeverity.Error]: [],
      [vscode.DiagnosticSeverity.Warning]: [],
      [vscode.DiagnosticSeverity.Information]: [],
      [vscode.DiagnosticSeverity.Hint]: [],
    };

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
              contentText: formatDiagMsg(list, sevBullet(sev)),
            },
          },
        });
      }
    } else if (displayMode === 'top-right') {
      if (cursorLineDiags && cursorLineDiags.length > 0 && topLine < editor.document.lineCount) {
        const endCol = editor.document.lineAt(topLine).text.length;
        const sev = cursorLineDiags[0].severity;
        buckets[sev].push({
          range: new vscode.Range(topLine, endCol, topLine, endCol),
          renderOptions: {
            after: {
              contentText: formatDiagMsg(cursorLineDiags, `${sevBullet(sev)}[L${cursorLine + 1}] `),
            },
          },
        });
      }
    } else {
      // 'cursor-line' (Helix modern inline-diagnostics)
      const linesToRender = cursorLinesSet ?? [cursorLine];
      for (const line of linesToRender) {
        const list = byLine.get(line);
        if (!list || list.length === 0 || line >= editor.document.lineCount) continue;
        const endCol = editor.document.lineAt(line).text.length;
        const sev = list[0].severity;
        buckets[sev].push({
          range: new vscode.Range(line, endCol, line, endCol),
          renderOptions: {
            after: {
              contentText: formatDiagMsg(list, sevBullet(sev)),
            },
          },
        });
      }
    }

    for (const sev of ALL_SEVERITIES) {
      const nextList = buckets[sev];
      const nextNonEmpty = nextList.length > 0;
      if (nextNonEmpty || !isSameEditor || this.diagBucketNonEmpty[sev]) {
        editor.setDecorations(this.diagDecorations[sev], nextList);
        this.diagBucketNonEmpty[sev] = nextNonEmpty;
      }
    }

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
      const summary = formatDiagMsg(cursorLineDiags);
      const nextText = `${icon} ${summary.length > 80 ? summary.slice(0, 79) + '…' : summary}`;
      const nextTooltip = cursorLineDiags
        .map((d) => `${d.source ? `[${d.source}] ` : ''}${d.message}`)
        .join('\n\n');
      if (this.lastDiagBarText !== nextText) {
        this.diagBar.text = nextText;
        this.lastDiagBarText = nextText;
      }
      if (this.lastDiagBarTooltip !== nextTooltip) {
        this.diagBar.tooltip = nextTooltip;
        this.lastDiagBarTooltip = nextTooltip;
      }
      if (!this.diagBarVisible) {
        this.diagBar.color = undefined;
        this.diagBar.show();
        this.diagBarVisible = true;
      }
    } else {
      this.hideDiagBar();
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

  /**
   * Sync VS Code's native GPU-composited `editor.cursorSmoothCaretAnimation` when
   * `helix.smoothCursor` is enabled, saving and cleanly restoring the user's original
   * setting whenever smooth cursor or Helix is disabled.
   */
  async applySmoothCursor(disabled: boolean, globalState: vscode.Memento): Promise<void> {
    const wantSmooth = !disabled && this.settings.smoothCursor;
    const edCfg = vscode.workspace.getConfiguration('editor');
    const inspected = edCfg.inspect<string>('cursorSmoothCaretAnimation');
    const currentGlobal = inspected?.globalValue;

    if (wantSmooth) {
      if (currentGlobal !== 'on') {
        const alreadySaved = globalState.get<string | null | undefined>(SAVED_SMOOTH_CARET_KEY);
        if (alreadySaved === undefined) {
          // Store null sentinel if user had no global override previously
          await globalState.update(SAVED_SMOOTH_CARET_KEY, currentGlobal ?? null);
        }
        await edCfg.update('cursorSmoothCaretAnimation', 'on', vscode.ConfigurationTarget.Global);
      }
    } else {
      const saved = globalState.get<string | null | undefined>(SAVED_SMOOTH_CARET_KEY);
      if (saved !== undefined) {
        await globalState.update(SAVED_SMOOTH_CARET_KEY, undefined);
        const restoreVal = saved === null ? undefined : saved;
        if (currentGlobal !== restoreVal) {
          await edCfg.update('cursorSmoothCaretAnimation', restoreVal, vscode.ConfigurationTarget.Global);
        }
      }
    }
  }

  /**
   * Guard against VS Code 1.97+ / Chromium `NativeEditContext` desynchronization bugs
   * where intercepting `type` on non-empty selections (`w`/`b`/`e`) causes EditContext to
   * emit `replacePreviousChar` / duplicate keys into the buffer. Cleanly saves and restores
   * the user's original `editor.editContext` setting when disabled.
   */
  async applyEditContextGuard(disabled: boolean, globalState: vscode.Memento): Promise<void> {
    const wantDisable = !disabled && this.settings.disableEditContext;
    const edCfg = vscode.workspace.getConfiguration('editor');
    const inspected = edCfg.inspect<boolean>('editContext');
    const currentGlobal = inspected?.globalValue;

    if (wantDisable) {
      if (currentGlobal !== false) {
        const alreadySaved = globalState.get<boolean | null | undefined>(SAVED_EDIT_CONTEXT_KEY);
        if (alreadySaved === undefined) {
          await globalState.update(SAVED_EDIT_CONTEXT_KEY, currentGlobal ?? null);
        }
        await edCfg.update('editContext', false, vscode.ConfigurationTarget.Global);
      }
    } else {
      const saved = globalState.get<boolean | null | undefined>(SAVED_EDIT_CONTEXT_KEY);
      if (saved !== undefined) {
        await globalState.update(SAVED_EDIT_CONTEXT_KEY, undefined);
        const restoreVal = saved === null ? undefined : saved;
        if (currentGlobal !== restoreVal) {
          await edCfg.update('editContext', restoreVal, vscode.ConfigurationTarget.Global);
        }
      }
    }
  }

  /**
   * Disable VS Code's `editor.selectionHighlight` while Helix is active so selection-first
   * motions (`w`, `b`, `e`, `f`, `t`) don't flash-highlight every matching substring in the file
   * (while keeping semantic LSP `editor.occurrencesHighlight` intact). Cleanly saves and restores
   * the user's original setting when disabled.
   */
  async applySelectionHighlightGuard(disabled: boolean, globalState: vscode.Memento): Promise<void> {
    const wantDisable = !disabled && this.settings.disableSelectionHighlight;
    const edCfg = vscode.workspace.getConfiguration('editor');
    const inspected = edCfg.inspect<boolean>('selectionHighlight');
    const currentGlobal = inspected?.globalValue;

    if (wantDisable) {
      if (currentGlobal !== false) {
        const alreadySaved = globalState.get<boolean | null | undefined>(SAVED_SELECTION_HIGHLIGHT_KEY);
        if (alreadySaved === undefined) {
          await globalState.update(SAVED_SELECTION_HIGHLIGHT_KEY, currentGlobal ?? null);
        }
        await edCfg.update('selectionHighlight', false, vscode.ConfigurationTarget.Global);
      }
    } else {
      const saved = globalState.get<boolean | null | undefined>(SAVED_SELECTION_HIGHLIGHT_KEY);
      if (saved !== undefined) {
        await globalState.update(SAVED_SELECTION_HIGHLIGHT_KEY, undefined);
        const restoreVal = saved === null ? undefined : saved;
        if (currentGlobal !== restoreVal) {
          await edCfg.update('selectionHighlight', restoreVal, vscode.ConfigurationTarget.Global);
        }
      }
    }
  }

  updateCursorLineHighlight(editor: vscode.TextEditor | undefined, disabled: boolean): void {
    if (!editor) {
      this.lastCursorLineEditor = undefined;
      this.lastCursorLineKey = '';
      return;
    }

    if (disabled || !this.settings.highlightCursorLine) {
      if (this.lastCursorLineEditor === editor && this.lastCursorLineKey === '') return;
      editor.setDecorations(this.cursorLineDecoration, []);
      this.lastCursorLineEditor = editor;
      this.lastCursorLineKey = '';
      return;
    }

    const sels = editor.selections;
    let key = '';
    const lineRanges: vscode.Range[] = [];

    if (sels.length === 1) {
      const sel = sels[0];
      if (sel.isEmpty) {
        const line = sel.active.line;
        key = String(line);
        if (this.lastCursorLineEditor === editor && this.lastCursorLineKey === key) return;
        lineRanges.push(new vscode.Range(line, 0, line, 0));
      } else {
        if (this.lastCursorLineEditor === editor && this.lastCursorLineKey === '') return;
      }
    } else {
      const seen = new Set<number>();
      const lines: number[] = [];
      for (let i = 0; i < sels.length; i++) {
        const sel = sels[i];
        if (!sel.isEmpty) continue;
        const line = sel.active.line;
        if (seen.has(line)) continue;
        seen.add(line);
        lines.push(line);
      }
      key = lines.join(',');
      if (this.lastCursorLineEditor === editor && this.lastCursorLineKey === key) return;
      for (let i = 0; i < lines.length; i++) {
        lineRanges.push(new vscode.Range(lines[i], 0, lines[i], 0));
      }
    }

    this.lastCursorLineEditor = editor;
    this.lastCursorLineKey = key;
    editor.setDecorations(this.cursorLineDecoration, lineRanges);
  }

  refreshDecorationsFromSettings(): void {
    const cfg = vscode.workspace.getConfiguration('helix');
    this.loadCachedSettings(cfg);
    // Reset diff caches so next update applies fresh settings
    this.lastAppearanceEditor = undefined;
    this.lastCursorLineKey = '\0';
    this.lastSecondaryKey = '\0';
    this.lastDiagKey = '';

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
      const offText = '$(circle-slash) HELIX OFF';
      if (this.lastModeBarText !== offText) {
        this.modeBar.text = offText;
        this.lastModeBarText = offText;
      }
      if (this.lastModeBarTone !== 'off') {
        this.modeBar.backgroundColor = undefined;
        this.modeBar.color = undefined;
        this.lastModeBarTone = 'off';
      }
      if (this.hintBarVisible) {
        this.hintBar.hide();
        this.hintBarVisible = false;
      }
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

    const nextText = `$(symbol-event) ${parts.join(' ')}`;
    if (this.lastModeBarText !== nextText) {
      this.modeBar.text = nextText;
      this.lastModeBarText = nextText;
    }

    let nextTone: string;
    let bg: vscode.ThemeColor;
    let fg: vscode.ThemeColor;
    if (status.recordingMacro || status.messageSeverity === 'error') {
      nextTone = 'error';
      bg = THEME_COLORS.errorBg;
      fg = THEME_COLORS.errorFg;
    } else if (status.messageSeverity === 'warning') {
      nextTone = 'warning';
      bg = THEME_COLORS.warningBg;
      fg = THEME_COLORS.warningFg;
    } else if (status.mode === 'select') {
      nextTone = 'select';
      bg = THEME_COLORS.selectBg;
      fg = THEME_COLORS.selectFg;
    } else if (status.mode === 'insert') {
      nextTone = 'insert';
      bg = THEME_COLORS.insertBg;
      fg = THEME_COLORS.insertFg;
    } else {
      nextTone = 'normal';
      bg = THEME_COLORS.normalBg;
      fg = THEME_COLORS.normalFg;
    }

    if (this.lastModeBarTone !== nextTone) {
      this.modeBar.backgroundColor = bg;
      this.modeBar.color = fg;
      this.lastModeBarTone = nextTone;
    }

    // Update live which-key hints for minor modes
    if (this.hintTimer) {
      clearTimeout(this.hintTimer);
      this.hintTimer = undefined;
    }

    const { showWhichKey: showHints, whichKeyDelayMs: delayMs } = this.settings;

    if (showHints && status.hints.length > 0) {
      const renderHints = () => {
        const compact = status.hints
          .slice(0, 10)
          .map((h) => `[${h.key}] ${h.label}`)
          .join('  ');
        if (!this.hintBarVisible || this.lastHintText !== compact) {
          this.hintBar.text = compact;
          this.hintBar.tooltip = status.hints.map((h) => `${h.key}: ${h.label}`).join('\n');
          this.lastHintText = compact;
          this.hintBar.show();
          this.hintBarVisible = true;
        }
      };
      if (delayMs <= 0) {
        renderHints();
      } else {
        this.hintTimer = setTimeout(renderHints, delayMs);
      }
    } else if (this.hintBarVisible) {
      this.hintBar.hide();
      this.hintBarVisible = false;
      this.lastHintText = '';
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
    if (!editor) {
      this.lastAppearanceEditor = undefined;
      return;
    }

    const desiredCursor = disabled
      ? vscode.TextEditorCursorStyle.Line
      : this.settings.cursorShapes[mode];

    let desiredLineNumbers: vscode.TextEditorLineNumbersStyle | undefined;
    if (!disabled) {
      if (lineNumberSetting === 'relative') {
        desiredLineNumbers =
          mode === 'insert'
            ? vscode.TextEditorLineNumbersStyle.On
            : vscode.TextEditorLineNumbersStyle.Relative;
      } else if (lineNumberSetting === 'absolute') {
        desiredLineNumbers = vscode.TextEditorLineNumbersStyle.On;
      }
    }

    const sameEditor = this.lastAppearanceEditor === editor;
    if (!sameEditor || this.lastCursorStyle !== desiredCursor) {
      editor.options.cursorStyle = desiredCursor;
      this.lastCursorStyle = desiredCursor;
    }
    if (desiredLineNumbers !== undefined && (!sameEditor || this.lastLineNumbers !== desiredLineNumbers)) {
      editor.options.lineNumbers = desiredLineNumbers;
      this.lastLineNumbers = desiredLineNumbers;
    }
    this.lastAppearanceEditor = editor;
  }

  updateSecondarySelections(
    editor: vscode.TextEditor | undefined,
    ranges: HelixRange[],
    primaryIndex: number,
  ): void {
    if (!editor) {
      this.lastSecondaryEditor = undefined;
      this.lastSecondaryKey = '';
      return;
    }
    if (ranges.length <= 1) {
      if (this.lastSecondaryEditor === editor && this.lastSecondaryKey === '') return;
      editor.setDecorations(this.secondarySelectionDecoration, []);
      this.lastSecondaryEditor = editor;
      this.lastSecondaryKey = '';
      return;
    }

    const secRanges: vscode.Range[] = [];
    let key = '';
    for (let i = 0; i < ranges.length; i++) {
      if (i === primaryIndex) continue;
      const from = rangeFrom(ranges[i]);
      const to = rangeTo(ranges[i]);
      key += `${from}:${to},`;
      const start = editor.document.positionAt(from);
      const end = editor.document.positionAt(to);
      secRanges.push(new vscode.Range(start, end));
    }
    if (this.lastSecondaryEditor === editor && this.lastSecondaryKey === key) return;
    this.lastSecondaryEditor = editor;
    this.lastSecondaryKey = key;
    editor.setDecorations(this.secondarySelectionDecoration, secRanges);
  }

  flashRanges(editor: vscode.TextEditor | undefined, ranges: { start: number; end: number }[]): void {
    if (!editor || ranges.length === 0) return;
    if (this.yankTimer) {
      clearTimeout(this.yankTimer);
      this.yankTimer = undefined;
    }
    const vsRanges = ranges.map(
      (r) => new vscode.Range(editor.document.positionAt(r.start), editor.document.positionAt(r.end)),
    );
    editor.setDecorations(this.yankDecoration, vsRanges);
    this.yankTimer = setTimeout(() => {
      this.yankTimer = undefined;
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

  showJumpLabels(
    editor: vscode.TextEditor | undefined,
    targets: JumpLabelTarget[],
    typedPrefix: string,
  ): void {
    if (!editor) return;
    const options: vscode.DecorationOptions[] = targets.map((t) => {
      const startPos = editor.document.positionAt(t.start);
      const remaining = typedPrefix ? t.label.slice(typedPrefix.length) : t.label;
      return {
        range: new vscode.Range(startPos, startPos),
        renderOptions: {
          before: {
            contentText: remaining,
            backgroundColor: '#ff007c',
            color: '#ffffff',
            fontWeight: 'bold',
            margin: '0 2px 0 0',
            textDecoration: 'none; border-radius: 2px; padding: 0 2px;',
          },
        },
      };
    });
    editor.setDecorations(this.jumpLabelDecoration, options);
  }

  clearJumpLabels(editor: vscode.TextEditor | undefined): void {
    if (!editor) return;
    editor.setDecorations(this.jumpLabelDecoration, []);
  }

  /** Apply Helix config.toml `[editor.*]` overrides (cursor-shape, inline-diagnostics, etc.) */
  applyConfigTomlOverrides(config: HelixConfig): void {
    if (config.cursorShape) {
      if (config.cursorShape.normal && CURSOR_STYLE_MAP[config.cursorShape.normal]) {
        this.settings.cursorShapes.normal = CURSOR_STYLE_MAP[config.cursorShape.normal];
      }
      if (config.cursorShape.insert && CURSOR_STYLE_MAP[config.cursorShape.insert]) {
        this.settings.cursorShapes.insert = CURSOR_STYLE_MAP[config.cursorShape.insert];
      }
      if (config.cursorShape.select && CURSOR_STYLE_MAP[config.cursorShape.select]) {
        this.settings.cursorShapes.select = CURSOR_STYLE_MAP[config.cursorShape.select];
      }
    }
    if (config.inlineDiagnostics) {
      const cl = config.inlineDiagnostics.cursorLine;
      const ol = config.inlineDiagnostics.otherLines;
      if (ol && ol !== 'disable') {
        this.settings.inlineDiagnostics = 'all-lines';
      } else if (cl === 'disable') {
        this.settings.inlineDiagnostics = 'off';
      } else if (cl) {
        this.settings.inlineDiagnostics = 'cursor-line';
      }
      const sevKey = (ol && ol !== 'disable' ? ol : cl) ?? 'hint';
      this.settings.inlineDiagnosticsMaxSev =
        sevKey === 'error'
          ? vscode.DiagnosticSeverity.Error
          : sevKey === 'warning'
            ? vscode.DiagnosticSeverity.Warning
            : sevKey === 'info'
              ? vscode.DiagnosticSeverity.Information
              : vscode.DiagnosticSeverity.Hint;
    }
    this.lastAppearanceEditor = undefined;
  }

  /** Apply per-language `languages.toml` & `[editor.soft-wrap]`/`whitespace`/`indent-guides` overrides. */
  applyLanguageAndEditorConfig(editor: vscode.TextEditor | undefined, config: HelixConfig): void {
    if (!editor) return;
    const langCfg = resolveLanguageConfig(config, editor.document.languageId);
    if (langCfg?.tabWidth !== undefined) {
      editor.options.tabSize = langCfg.tabWidth;
    }
    if (langCfg?.indentUnit !== undefined) {
      editor.options.insertSpaces = langCfg.indentUnit !== '\t';
    }
    const edCfg = vscode.workspace.getConfiguration('editor', editor.document.uri);
    const softWrap = langCfg?.softWrap ?? config.softWrap;
    if (softWrap?.enable !== undefined) {
      const desiredWrap = softWrap.enable
        ? softWrap.wrapAtTextWidth
          ? 'wordWrapColumn'
          : 'on'
        : 'off';
      if (edCfg.get<string>('wordWrap') !== desiredWrap) {
        void edCfg.update('wordWrap', desiredWrap, vscode.ConfigurationTarget.Global);
      }
    }
    if (config.whitespace?.render !== undefined) {
      if (edCfg.get<string>('renderWhitespace') !== config.whitespace.render) {
        void edCfg.update('renderWhitespace', config.whitespace.render, vscode.ConfigurationTarget.Global);
      }
    }
    if (config.indentGuides?.render !== undefined) {
      if (edCfg.get<boolean>('guides.indentation') !== config.indentGuides.render) {
        void edCfg.update('guides.indentation', config.indentGuides.render, vscode.ConfigurationTarget.Global);
      }
    }
  }

  dispose(): void {
    if (this.hintTimer) clearTimeout(this.hintTimer);
    if (this.messageTimer) clearTimeout(this.messageTimer);
    if (this.yankTimer) clearTimeout(this.yankTimer);
    this.diagCache.clear();
    this.modeBar.dispose();
    this.hintBar.dispose();
    this.diagBar.dispose();
    this.yankDecoration.dispose();
    this.secondarySelectionDecoration.dispose();
    this.searchPreviewDecoration.dispose();
    this.jumpLabelDecoration.dispose();
    this.cursorLineDecoration.dispose();
    for (const dec of Object.values(this.diagDecorations)) {
      dec.dispose();
    }
  }
}
