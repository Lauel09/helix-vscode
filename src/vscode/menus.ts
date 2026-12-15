import * as vscode from 'vscode';
import { buildHelixCommandCatalog, HelixCommandCatalogEntry } from '../core/catalog';
import { HelixEngine } from '../core/engine';
import {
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
};

function buildItemsForMinorMode(minor: MinorMode): MinorMenuItem[] {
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

  switch (minor) {
    case 'space':
      return fromMap(SPACE_MAP);
    case 'goto':
      return fromMap(GOTO_MAP);
    case 'match':
      return fromMap(MATCH_MAP);
    case 'view':
    case 'view_sticky':
      return fromMap(VIEW_MAP);
    case 'window':
      return fromMap(WINDOW_MAP);
    case 'window_move':
      return fromMap(WINDOW_MOVE_MAP);
    case 'unimpaired_next':
      return fromMap(UNIMPAIRED_NEXT_MAP);
    case 'unimpaired_prev':
      return fromMap(UNIMPAIRED_PREV_MAP);
    case 'textobject_inner':
    case 'textobject_around':
      return [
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
    case 'register':
      return [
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
    default:
      return [];
  }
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

  syncForMinorMode(
    minor: MinorMode,
    options: {
      enabled: boolean;
      delayMs: number;
      onKey: (key: string) => void;
      onCancel: () => void;
    },
  ): void {
    // If minor mode hasn't changed and menu is already open/scheduled, keep it
    if (minor === this.activeMinorMode && (this.activePicker || this.openTimer)) {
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

  closeCurrent(suppressCancel = true): void {
    if (this.openTimer) {
      clearTimeout(this.openTimer);
      this.openTimer = undefined;
    }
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
  }
}

/**
 * Helix Command Palette (`Space ?`), mimicking native Helix's `name | bindings | doc` palette!
 * Shows total & filtered count, allows fuzzy search across name/bindings/doc, and executes the chosen command.
 */
export async function openHelixCommandPalette(engine: HelixEngine): Promise<void> {
  const catalog = buildHelixCommandCatalog();
  const total = catalog.length;

  const allItems: PaletteItem[] = catalog.map((entry) => {
    const bindingStr = entry.bindings.length > 0 ? entry.bindings.join(' ') : '';
    const desc = bindingStr ? `${bindingStr.padEnd(14, ' ')}  ${entry.doc}` : entry.doc;
    return {
      label: entry.name,
      description: desc,
      entry,
    };
  });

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
      const matched = allItems.filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          (it.description ?? '').toLowerCase().includes(q),
      ).length;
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
