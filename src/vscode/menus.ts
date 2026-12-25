import * as vscode from 'vscode';
import { buildHelixCommandCatalog, HelixCommandCatalogEntry } from '../core/catalog';
import { HelixEngine } from '../core/engine';
import {
  DEBUG_MAP,
  GIT_HUNK_MAP,
  GOTO_MAP,
  MATCH_MAP,
  SPACE_MAP,
  UNIMPAIRED_NEXT_MAP,
  UNIMPAIRED_PREV_MAP,
  VIEW_MAP,
  WINDOW_MAP,
  WINDOW_MOVE_MAP,
} from '../core/keymap';
import { MinorMode } from '../core/types';

interface MinorMenuItem extends vscode.QuickPickItem {
  rawKey: string;
}

interface PaletteItem extends vscode.QuickPickItem {
  entry: HelixCommandCatalogEntry;
}

const MENU_TITLES: Partial<Record<Exclude<MinorMode, null>, string>> = {
  space: 'Space',
  goto: 'Goto (g)',
  match: 'Match (m)',
  view: 'View (z)',
  view_sticky: 'View — Sticky (Z)',
  window: 'Window (Ctrl-w)',
  window_move: 'Window Move (Ctrl-w m)',
  unimpaired_next: 'Next (])',
  unimpaired_prev: 'Previous ([)',
  textobject_inner: 'Inside Textobject (mi)',
  textobject_around: 'Around Textobject (ma)',
  register: 'Select Register (")',
  debug: 'Debug (Space G)',
  git_hunk: 'Git Hunk (Space H)',
};

const MINOR_MENU_ITEMS_CACHE = new Map<MinorMode, MinorMenuItem[]>();

function buildItemsForMinorMode(minor: MinorMode): MinorMenuItem[] {
  const cached = MINOR_MENU_ITEMS_CACHE.get(minor);
  if (cached) return cached;

  const fromMap = (map: Record<string, { command: string; label: string }>): MinorMenuItem[] =>
    Object.entries(map)
      .filter(([k]) => !k.startsWith('C-') && k !== 'Left' && k !== 'Right' && k !== 'Up' && k !== 'Down' && k !== 'PageUp' && k !== 'PageDown')
      .map(([rawKey, info]) => {
        const displayKey = rawKey === ' ' ? 'Space' : rawKey;
        return {
          label: displayKey.padEnd(4, ' '),
          description: info.label,
          rawKey,
        };
      });

  let items: MinorMenuItem[];
  switch (minor) {
    case 'space':
      items = fromMap(SPACE_MAP);
      break;
    case 'goto':
      items = fromMap(GOTO_MAP);
      break;
    case 'match':
      items = fromMap(MATCH_MAP);
      break;
    case 'view':
    case 'view_sticky':
      items = fromMap(VIEW_MAP);
      break;
    case 'window':
      items = fromMap(WINDOW_MAP);
      break;
    case 'window_move':
      items = fromMap(WINDOW_MOVE_MAP);
      break;
    case 'unimpaired_next':
      items = fromMap(UNIMPAIRED_NEXT_MAP);
      break;
    case 'unimpaired_prev':
      items = fromMap(UNIMPAIRED_PREV_MAP);
      break;
    case 'debug':
      items = fromMap(DEBUG_MAP);
      break;
    case 'git_hunk':
      items = fromMap(GIT_HUNK_MAP);
      break;
    case 'textobject_inner':
    case 'textobject_around':
      items = [
        { label: 'w   ', description: 'Word', rawKey: 'w' },
        { label: 'W   ', description: 'WORD (whitespace-delimited)', rawKey: 'W' },
        { label: 'p   ', description: 'Paragraph', rawKey: 'p' },
        { label: 'm   ', description: 'Closest surrounding pair', rawKey: 'm' },
        { label: 'f   ', description: 'Function (Tree-sitter AST)', rawKey: 'f' },
        { label: 't   ', description: 'Type / class / struct (Tree-sitter AST)', rawKey: 't' },
        { label: 'a   ', description: 'Parameter / argument (Tree-sitter AST)', rawKey: 'a' },
        { label: 'c   ', description: 'Comment (Tree-sitter AST)', rawKey: 'c' },
        { label: 'T   ', description: 'Test (Tree-sitter AST)', rawKey: 'T' },
        { label: 'e   ', description: 'Entry / property (Tree-sitter AST)', rawKey: 'e' },
        { label: '(   ', description: 'Parentheses ( )', rawKey: '(' },
        { label: '[   ', description: 'Brackets [ ]', rawKey: '[' },
        { label: '{   ', description: 'Braces { }', rawKey: '{' },
        { label: '<   ', description: 'Angle brackets < >', rawKey: '<' },
        { label: '"   ', description: 'Double quotes " "', rawKey: '"' },
        { label: "'   ", description: "Single quotes ' '", rawKey: "'" },
        { label: '`   ', description: 'Backticks ` `', rawKey: '`' },
      ];
      break;
    case 'register':
      items = [
        { label: '"   ', description: 'Default yank/delete register', rawKey: '"' },
        { label: '+   ', description: 'System clipboard', rawKey: '+' },
        { label: '*   ', description: 'Primary clipboard', rawKey: '*' },
        { label: '/   ', description: 'Search register', rawKey: '/' },
        { label: '_   ', description: 'Black hole register (discard)', rawKey: '_' },
        { label: '%   ', description: 'Current file path (read-only)', rawKey: '%' },
        { label: '#   ', description: 'Selection indices (read-only)', rawKey: '#' },
        { label: '.   ', description: 'Current selection contents (read-only)', rawKey: '.' },
        { label: '@   ', description: 'Default macro register', rawKey: '@' },
      ];
      break;
    default:
      items = [];
  }
  MINOR_MENU_ITEMS_CACHE.set(minor, items);
  return items;
}

/**
 * Interactive Helix Minor-Mode Popup controller (`Space`, `g`, `m`, `z`, `Ctrl-w`, `[`, `]`, `mi`/`ma`).
 * Pressing any key immediately dispatches that key into HelixEngine (no Enter required),
 * while also supporting arrow/mouse browsing and seamless sub-menu chaining!
 */
export class HelixMenuController implements vscode.Disposable {
  private activePicker: vscode.QuickPick<MinorMenuItem> | undefined;
  private activeSuppressCancel: (() => void) | undefined;
  private activeMinorMode: MinorMode = null;
  private openTimer: NodeJS.Timeout | undefined;
  private overlayDec: vscode.TextEditorDecorationType | undefined;
  private overlayEditor: vscode.TextEditor | undefined;

  syncForMinorMode(
    minor: MinorMode,
    options: {
      enabled: boolean;
      delayMs: number;
      style?: 'quickpick' | 'overlay';
      onKey: (key: string) => void;
      onCancel: () => void;
    },
  ): void {
    // If minor mode hasn't changed and menu is already open/scheduled, keep it
    if (minor === this.activeMinorMode && (this.activePicker || this.openTimer || this.overlayEditor)) {
      return;
    }

    this.closeCurrent(true);
    this.activeMinorMode = minor;

    if (!options.enabled || !minor || !(minor in MENU_TITLES)) {
      return;
    }

    const items = buildItemsForMinorMode(minor);
    if (items.length === 0) return;

    const show = () => {
      this.openTimer = undefined;
      if (this.activeMinorMode !== minor) return;

      // Native Helix-style compact bottom-right corner overlay (optional alternative to QuickPick)
      if (options.style === 'overlay' && vscode.window.activeTextEditor) {
        this.renderCornerOverlay(vscode.window.activeTextEditor, MENU_TITLES[minor] ?? '', items);
        return;
      }

      const qp = vscode.window.createQuickPick<MinorMenuItem>();
      qp.title = MENU_TITLES[minor];
      qp.placeholder = 'Press a key to run immediately, or select with ↑/↓ + Enter (Esc to cancel)';
      qp.items = items;
      qp.matchOnDescription = false;

      let handled = false;
      let suppressed = false;

      // Instant single-key dispatch — mimics native Helix's key popup!
      qp.onDidChangeValue((val) => {
        if (handled || val.length === 0) return;
        handled = true;
        suppressed = true;
        const key = val.length === 1 ? val : val[val.length - 1];
        this.closeCurrent(true);
        options.onKey(key);
      });

      // Also support Enter / click selection
      qp.onDidAccept(() => {
        if (handled) return;
        handled = true;
        suppressed = true;
        const selected = qp.selectedItems[0];
        this.closeCurrent(true);
        if (selected) {
          options.onKey(selected.rawKey);
        }
      });

      qp.onDidHide(() => {
        if (this.activePicker === qp) {
          this.activePicker = undefined;
          this.activeSuppressCancel = undefined;
          this.activeMinorMode = null;
        }
        qp.dispose();
        if (!handled && !suppressed) {
          options.onCancel();
        }
      });

      this.activePicker = qp;
      this.activeSuppressCancel = () => {
        suppressed = true;
      };
      qp.show();
    };

    // Space menu opens immediately at delayMs (default 0ms) just like native Helix
    const delay = Math.max(0, options.delayMs);
    if (delay === 0) {
      show();
    } else {
      this.openTimer = setTimeout(show, delay);
    }
  }

  private renderCornerOverlay(
    editor: vscode.TextEditor,
    title: string,
    items: MinorMenuItem[],
  ): void {
    if (!this.overlayDec) {
      this.overlayDec = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        before: { color: new vscode.ThemeColor('textLink.foreground') },
        after: { color: new vscode.ThemeColor('editorWidget.foreground') },
      });
    }
    const visible = editor.visibleRanges[0];
    const line = visible
      ? Math.max(0, Math.min(editor.document.lineCount - 1, visible.end.line - 1))
      : 0;
    const grid = items
      .slice(0, 18)
      .map((it) => `${it.label.trim().padEnd(3, ' ')} ${(it.description ?? '').slice(0, 22)}`)
      .join('   ·   ');

    const width = 'clamp(320px, 34vw, 560px)';
    const left = `max(24px, calc(100vw - 160px - ${width}))`;
    const baseCss =
      `none; position: absolute; left: ${left}; width: ${width}; box-sizing: border-box; ` +
      'font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; ' +
      'background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 90%, transparent); ' +
      'border: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 55%, transparent); ' +
      'backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); pointer-events: none; z-index: 60;';

    const headerCss =
      `${baseCss} top: -72px; height: 26px; padding: 0 12px; display: flex; align-items: center; ` +
      'font-size: 12px; font-weight: 700; border-bottom: none; border-radius: 6px 6px 0 0;';
    const bodyCss =
      `${baseCss} top: -46px; height: auto; padding: 6px 12px 8px 12px; display: block; ` +
      'font-size: 11.5px; line-height: 1.5; white-space: normal; border-top: none; ' +
      'border-radius: 0 0 6px 6px; box-shadow: 0 8px 24px rgba(0,0,0,0.32);';

    this.overlayEditor = editor;
    editor.setDecorations(this.overlayDec, [
      {
        range: new vscode.Range(line, 0, line, 0),
        renderOptions: {
          before: { contentText: `⌘  ${title}  (Esc to cancel)`, textDecoration: headerCss },
          after: { contentText: grid, textDecoration: bodyCss },
        },
      },
    ]);
  }

  private clearOverlay(): void {
    if (this.overlayEditor && this.overlayDec) {
      try {
        this.overlayEditor.setDecorations(this.overlayDec, []);
      } catch {
        // ignore disposed editor
      }
    }
    this.overlayEditor = undefined;
  }

  closeCurrent(suppressCancel = true): void {
    if (this.openTimer) {
      clearTimeout(this.openTimer);
      this.openTimer = undefined;
    }
    this.clearOverlay();
    if (this.activePicker) {
      const qp = this.activePicker;
      const suppress = this.activeSuppressCancel;
      this.activePicker = undefined;
      this.activeSuppressCancel = undefined;
      this.activeMinorMode = null;
      if (suppressCancel) suppress?.();
      qp.hide();
    } else {
      this.activeMinorMode = null;
    }
  }

  dispose(): void {
    this.closeCurrent(true);
    this.overlayDec?.dispose();
    this.overlayDec = undefined;
  }
}

let cachedPaletteItems: (PaletteItem & { searchLower: string })[] | null = null;

function getPaletteItems(): (PaletteItem & { searchLower: string })[] {
  if (cachedPaletteItems) return cachedPaletteItems;
  const catalog = buildHelixCommandCatalog();
  cachedPaletteItems = catalog.map((entry) => {
    const bindingStr = entry.bindings.length > 0 ? entry.bindings.join(' ') : '';
    const desc = bindingStr ? `${bindingStr.padEnd(14, ' ')}  ${entry.doc}` : entry.doc;
    return {
      label: entry.name,
      description: desc,
      entry,
      searchLower: `${entry.name}\n${desc}`.toLowerCase(),
    };
  });
  return cachedPaletteItems;
}

/**
 * Helix Command Palette (`Space ?`), mimicking native Helix's `name | bindings | doc` palette!
 * Shows total & filtered count, allows fuzzy search across name/bindings/doc, and executes the chosen command.
 */
export async function openHelixCommandPalette(engine: HelixEngine): Promise<void> {
  const allItems = getPaletteItems();
  const total = allItems.length;

  const picked = await new Promise<HelixCommandCatalogEntry | undefined>((resolve) => {
    const qp = vscode.window.createQuickPick<PaletteItem>();
    qp.title = `Helix Command Palette (${total}/${total})`;
    qp.placeholder = 'Search Helix commands, keybindings, or descriptions...';
    qp.items = allItems;
    qp.matchOnDescription = true;

    qp.onDidChangeValue((val) => {
      const q = val.trim().toLowerCase();
      if (!q) {
        qp.title = `Helix Command Palette (${total}/${total})`;
        return;
      }
      let matched = 0;
      for (let i = 0; i < allItems.length; i++) {
        if (allItems[i].searchLower.includes(q)) matched++;
      }
      qp.title = `Helix Command Palette (${matched}/${total})`;
    });

    let settled = false;
    qp.onDidAccept(() => {
      settled = true;
      const sel = qp.selectedItems[0];
      qp.hide();
      resolve(sel?.entry);
    });

    qp.onDidHide(() => {
      if (!settled) resolve(undefined);
      qp.dispose();
    });

    qp.show();
  });

  if (!picked) return;

  if (picked.kind === 'typable') {
    await engine.executeCommandLine(picked.name.slice(1));
  } else {
    await engine.executeCommand(picked.name);
  }
}
