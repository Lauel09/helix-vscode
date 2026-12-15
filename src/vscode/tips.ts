import * as vscode from 'vscode';
import { computeTipDisplayMs, HelixTip, HelixTipRotator } from '../core/tips';

const INITIAL_DELAY_MS = 10_000;
const INSERT_RETRY_DELAY_MS = 10_000;

const CARD_WIDTH_PX = 500;
const HEADER_HEIGHT_PX = 48;

function buildHeaderCss(leftExpr: string): string {
  return (
    `none; position: absolute; left: ${leftExpr}; top: 0px; ` +
    `width: ${CARD_WIDTH_PX}px; height: ${HEADER_HEIGHT_PX}px; ` +
    'box-sizing: border-box; padding: 0 22px; display: flex; align-items: center; ' +
    'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; ' +
    'font-size: 18px; font-weight: 600; letter-spacing: 0.01em; ' +
    'white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ' +
    'background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 38%, transparent); ' +
    'border: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 45%, transparent); ' +
    'border-bottom: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 22%, transparent); ' +
    'border-radius: 12px 12px 0 0; ' +
    'backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); ' +
    'pointer-events: none; z-index: 50;'
  );
}

function buildBodyCss(leftExpr: string): string {
  return (
    `none; position: absolute; left: ${leftExpr}; top: ${HEADER_HEIGHT_PX}px; ` +
    `width: ${CARD_WIDTH_PX}px; height: auto; ` +
    'box-sizing: border-box; padding: 14px 22px 18px 22px; display: block; ' +
    'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; ' +
    'font-size: 17px; font-weight: 400; line-height: 1.5; letter-spacing: 0.01em; ' +
    'white-space: normal; word-wrap: break-word; overflow-wrap: break-word; ' +
    'background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 38%, transparent); ' +
    'border: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 45%, transparent); ' +
    'border-top: none; border-radius: 0 0 12px 12px; ' +
    'box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24); ' +
    'backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); ' +
    'pointer-events: none; z-index: 50;'
  );
}

/**
 * Floating semi-transparent Helix learning card pinned in the top-right corner
 * right beside the minimap.
 *
 * - Positioned with `position: absolute` + `calc(100vw - ...)` inside `.view-line`
 *   (because Monaco sets `contain: strict` on its 1,000,000px `.lines-content` canvas,
 *   which makes `position: fixed; right:` go off-screen).
 * - Large, clean sans-serif typography (`18px`/`17px`) with true CSS word wrapping.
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
  private disposed = false;

  constructor(
    private readonly isExtensionEnabled: () => boolean,
    private readonly isInsertMode: () => boolean,
  ) {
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

  private getSettings(): { enabled: boolean; intervalMs: number; readingWpm: number } {
    const cfg = vscode.workspace.getConfiguration('helix');
    const enabled = cfg.get<boolean>('learningHints.enabled', true);
    const intervalSec = Math.max(15, cfg.get<number>('learningHints.intervalSeconds', 90));
    const readingWpm = Math.max(80, Math.min(400, cfg.get<number>('learningHints.readingWpm', 160)));
    return { enabled, intervalMs: intervalSec * 1_000, readingWpm };
  }

  refreshFromConfig(isInitial = false): void {
    if (this.disposed) return;
    const { enabled, intervalMs } = this.getSettings();
    if (!enabled || !this.isExtensionEnabled()) {
      this.dismiss(false);
      this.clearNextTimer();
      return;
    }
    this.scheduleNext(isInitial ? Math.min(INITIAL_DELAY_MS, intervalMs) : intervalMs);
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
    const { enabled, intervalMs, readingWpm } = this.getSettings();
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
      const { enabled, intervalMs } = this.getSettings();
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
    const minimapEnabled = vscode.workspace
      .getConfiguration('editor')
      .get<boolean>('minimap.enabled', true);

    // Keep a crisp ~28px breathing gap to the left of the minimap across screen sizes
    const rightReservePx = minimapEnabled ? CARD_WIDTH_PX + 310 : CARD_WIDTH_PX + 160;
    const leftExpr = `max(440px, calc(100vw - ${rightReservePx}px))`;

    const headerText = `✦  ${tip.keys}   ·   ${tip.category}`;
    const bodyText = tip.text.replace(/\r?\n/g, ' ');

    editor.setDecorations(this.cardDec, [
      {
        range: new vscode.Range(anchorLine, 0, anchorLine, 0),
        renderOptions: {
          before: {
            contentText: headerText,
            textDecoration: buildHeaderCss(leftExpr),
          },
          after: {
            contentText: bodyText,
            textDecoration: buildBodyCss(leftExpr),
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
