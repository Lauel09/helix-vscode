import * as vscode from 'vscode';
import {
  buildTipCardLayout,
  computeTipDisplayMs,
  HelixTip,
  HelixTipRotator,
  TipCardPosition,
  TipCardSize,
} from '../core/tips';

const INITIAL_DELAY_MS = 10_000;
const INSERT_RETRY_DELAY_MS = 10_000;
const MASTERED_TIPS_STATE_KEY = 'helix.masteredTipIds';

/**
 * Floating semi-transparent Helix learning card pinned in the top-right corner
 * right beside the minimap.
 *
 * - Positioned with `position: absolute` + `calc(100vw - ...)` inside `.view-line`
 *   (because Monaco sets `contain: strict` on its 1,000,000px `.lines-content` canvas,
 *   which makes `position: fixed; right:` go off-screen).
 * - Viewport-proportional sizing, typography, and spacing via CSS `clamp(..., min(vw, vh), ...)`
 *   so the card scales cleanly from 13" laptops up to large desktop displays.
 * - Semi-transparent frosted glass (`color-mix` + `backdrop-filter: blur`) adapting to any theme.
 * - `pointer-events: none` so it never interferes with editing or clicks.
 * - Auto-hides after a comfortable human reading duration and pauses during Insert mode.
 * - Disable immediately via `"helix.learningHints.enabled": false`.
 */
export class HelixTipsController implements vscode.Disposable {
  private readonly cardDec: vscode.TextEditorDecorationType;
  private readonly rotator = new HelixTipRotator();
  private activeTip: HelixTip | null = null;
  private renderedEditor: vscode.TextEditor | undefined;
  private hideTimer: NodeJS.Timeout | undefined;
  private nextTimer: NodeJS.Timeout | undefined;
  private sidebarOpen = true;
  private disposed = false;
  private cachedSettings: {
    enabled: boolean;
    intervalMs: number;
    readingWpm: number;
    position: TipCardPosition;
    size: TipCardSize;
  } = { enabled: true, intervalMs: 90_000, readingWpm: 160, position: 'top-right', size: 'normal' };
  private cachedMinimapEnabled = true;

  constructor(
    private readonly isExtensionEnabled: () => boolean,
    private readonly isInsertMode: () => boolean,
    private readonly globalState?: vscode.Memento,
  ) {
    const savedMastered = this.globalState?.get<string[]>(MASTERED_TIPS_STATE_KEY, []) ?? [];
    if (savedMastered.length > 0) {
      this.rotator.setMasteredIds(savedMastered);
    }
    this.cardDec = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      before: {
        color: new vscode.ThemeColor('textLink.foreground'),
      },
      after: {
        color: new vscode.ThemeColor('editorWidget.foreground'),
      },
    });

    this.refreshFromConfig(true);
  }

  private reloadCachedSettings(): {
    enabled: boolean;
    intervalMs: number;
    readingWpm: number;
    position: TipCardPosition;
    size: TipCardSize;
  } {
    const cfg = vscode.workspace.getConfiguration('helix');
    const enabled = cfg.get<boolean>('learningHints.enabled', true);
    const intervalSec = Math.max(15, cfg.get<number>('learningHints.intervalSeconds', 90));
    const readingWpm = Math.max(80, Math.min(400, cfg.get<number>('learningHints.readingWpm', 160)));
    const position = cfg.get<TipCardPosition>('learningHints.position', 'top-right');
    const size = cfg.get<TipCardSize>('learningHints.size', 'normal');
    this.cachedSettings = { enabled, intervalMs: intervalSec * 1_000, readingWpm, position, size };
    this.cachedMinimapEnabled = vscode.workspace
      .getConfiguration('editor')
      .get<boolean>('minimap.enabled', true);
    return this.cachedSettings;
  }

  /** Mark the currently visible tip as mastered ("don't show again") and dismiss it. */
  async masterCurrentTip(): Promise<boolean> {
    if (!this.activeTip) return false;
    this.rotator.markMastered(this.activeTip.id);
    await this.globalState?.update(MASTERED_TIPS_STATE_KEY, this.rotator.getMasteredIds());
    this.dismiss(true);
    return true;
  }

  /** Clear all mastered tips so the full catalog rotates again. */
  async resetMasteredTips(): Promise<void> {
    this.rotator.resetMastered();
    await this.globalState?.update(MASTERED_TIPS_STATE_KEY, []);
  }

  refreshFromConfig(isInitial = false): void {
    if (this.disposed) return;
    const { enabled, intervalMs } = this.reloadCachedSettings();
    if (!enabled || !this.isExtensionEnabled()) {
      this.dismiss(false);
      this.clearNextTimer();
      return;
    }
    if (this.activeTip) {
      this.rerender();
    }
    this.scheduleNext(isInitial ? Math.min(INITIAL_DELAY_MS, intervalMs) : intervalMs);
  }

  /**
   * Sync whether the primary VS Code sidebar (Explorer/Search/etc.) is open,
   * immediately repositioning any visible tip card to maintain a constant gap
   * beside the minimap.
   */
  setSidebarOpen(open: boolean): void {
    if (this.sidebarOpen === open) return;
    this.sidebarOpen = open;
    this.rerender();
  }

  toggleSidebarOpen(): void {
    this.sidebarOpen = !this.sidebarOpen;
    this.rerender();
  }

  /**
   * Re-pin the active floating card when the user scrolls or switches editors.
   */
  rerender(): void {
    if (this.disposed || !this.activeTip) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.isExtensionEnabled()) {
      this.clearDecorations();
      return;
    }
    this.renderTipInEditor(editor, this.activeTip);
  }

  /**
   * Show the next shuffled tip immediately (called on schedule or via `Helix: Show Next Tip`).
   */
  showNext(force = false): void {
    if (this.disposed) return;
    const { enabled, intervalMs, readingWpm } = this.cachedSettings;
    if (!force && (!enabled || !this.isExtensionEnabled())) {
      this.dismiss(false);
      this.clearNextTimer();
      return;
    }

    if (!force && this.isInsertMode()) {
      this.scheduleNext(INSERT_RETRY_DELAY_MS);
      return;
    }

    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      if (enabled && this.isExtensionEnabled()) {
        this.scheduleNext(intervalMs);
      }
      return;
    }

    const tip = this.rotator.next();
    if (!tip) return;
    this.presentTip(editor, tip, readingWpm, enabled && this.isExtensionEnabled() ? intervalMs : null);
  }

  dismiss(reschedule = false): void {
    this.clearHideTimer();
    this.activeTip = null;
    this.clearDecorations();
    if (reschedule) {
      const { enabled, intervalMs } = this.cachedSettings;
      if (enabled && this.isExtensionEnabled()) {
        this.scheduleNext(intervalMs);
      }
    }
  }

  private presentTip(
    editor: vscode.TextEditor,
    tip: HelixTip,
    readingWpm: number,
    nextIntervalMs: number | null,
  ): void {
    this.clearHideTimer();
    this.activeTip = tip;
    this.renderTipInEditor(editor, tip);

    const displayMs = computeTipDisplayMs(tip, readingWpm);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = undefined;
      this.activeTip = null;
      this.clearDecorations();
      if (nextIntervalMs !== null) {
        this.scheduleNext(nextIntervalMs);
      }
    }, displayMs);
  }

  private renderTipInEditor(editor: vscode.TextEditor, tip: HelixTip): void {
    if (this.renderedEditor && this.renderedEditor !== editor) {
      this.clearDecorationsOn(this.renderedEditor);
    }
    this.renderedEditor = editor;

    const lineCount = editor.document.lineCount;
    if (lineCount === 0) {
      this.clearDecorationsOn(editor);
      return;
    }

    const visibleTop = editor.visibleRanges[0]?.start.line ?? 0;
    const anchorLine = Math.min(visibleTop + 1, lineCount - 1);
    const minimapEnabled = this.cachedMinimapEnabled;
    const editorColumns = Math.max(1, vscode.window.tabGroups.all.length);

    const layout = buildTipCardLayout(minimapEnabled, editorColumns, this.sidebarOpen, {
      position: this.cachedSettings.position,
      size: this.cachedSettings.size,
    });

    const headerText = `✦  ${tip.keys}   ·   ${tip.category}`;
    const bodyText = tip.text.replace(/\r?\n/g, ' ');

    editor.setDecorations(this.cardDec, [
      {
        range: new vscode.Range(anchorLine, 0, anchorLine, 0),
        renderOptions: {
          before: {
            contentText: headerText,
            textDecoration: layout.headerCss,
          },
          after: {
            contentText: bodyText,
            textDecoration: layout.bodyCss,
          },
        },
      },
    ]);
  }

  private clearDecorations(): void {
    if (this.renderedEditor) {
      this.clearDecorationsOn(this.renderedEditor);
      this.renderedEditor = undefined;
    }
    if (vscode.window.activeTextEditor) {
      this.clearDecorationsOn(vscode.window.activeTextEditor);
    }
  }

  private clearDecorationsOn(editor: vscode.TextEditor): void {
    try {
      editor.setDecorations(this.cardDec, []);
    } catch {
      // Ignore disposed editor
    }
  }

  private scheduleNext(delayMs: number): void {
    this.clearNextTimer();
    if (this.disposed) return;
    this.nextTimer = setTimeout(() => {
      this.nextTimer = undefined;
      this.showNext(false);
    }, delayMs);
  }

  private clearHideTimer(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = undefined;
    }
  }

  private clearNextTimer(): void {
    if (this.nextTimer) {
      clearTimeout(this.nextTimer);
      this.nextTimer = undefined;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearHideTimer();
    this.clearNextTimer();
    this.clearDecorations();
    this.cardDec.dispose();
  }
}
