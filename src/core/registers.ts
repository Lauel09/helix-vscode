import { TextDocumentModel } from './document';
import { rangeFrom, rangeTo, SelectionSet } from './selection';

/**
 * Complete Helix Register Store (`docs.helix-editor.com/usage.html#registers`).
 *
 * Each register stores an array of strings (one per selection, for multi-cursor yank/paste).
 * Supports:
 *  - `"` default yank register
 *  - `+` / `*` system / primary clipboards (bridged asynchronously via HostBridge)
 *  - `/` search register (with history)
 *  - `:` command register (with history)
 *  - `@` macro register (plus any named register a-z for macros)
 *  - `_` black hole register (discards writes, reads empty)
 *  - `%` read-only current file path/name
 *  - `#` read-only 1-based selection indices
 *  - `.` read-only current selection contents
 *  - `a-z` / any user-named register
 */
export class RegisterStore {
  private registers = new Map<string, string[]>();
  private searchHistory: string[] = [];
  private commandHistory: string[] = [];

  write(name: string, values: string[]): void {
    if (name === '_' || name === '%' || name === '#' || name === '.') {
      return; // black hole or read-only special registers
    }
    this.registers.set(name, [...values]);
    if (name === '/' && values.length > 0 && values[0].length > 0) {
      this.pushHistory(this.searchHistory, values[0]);
    }
    if (name === ':' && values.length > 0 && values[0].length > 0) {
      this.pushHistory(this.commandHistory, values[0]);
    }
  }

  read(
    name: string,
    context?: {
      uri?: string;
      doc?: TextDocumentModel;
      selections?: SelectionSet;
      clipboard?: string;
    },
  ): string[] {
    switch (name) {
      case '_':
        return [];
      case '%':
        return context?.uri ? [context.uri] : [''];
      case '#': {
        const count = context?.selections?.length ?? 1;
        return Array.from({ length: count }, (_, i) => String(i + 1));
      }
      case '.': {
        if (context?.doc && context?.selections) {
          return context.selections.ranges.map((r) => context.doc!.slice(rangeFrom(r), rangeTo(r)));
        }
        return [''];
      }
      case '+':
      case '*':
        if (context?.clipboard !== undefined) {
          return [context.clipboard];
        }
        return this.registers.get(name) ?? [];
      default:
        return this.registers.get(name) ?? [];
    }
  }

  readFirst(
    name: string,
    context?: {
      uri?: string;
      doc?: TextDocumentModel;
      selections?: SelectionSet;
      clipboard?: string;
    },
  ): string | undefined {
    const vals = this.read(name, context);
    return vals.length > 0 ? vals[0] : undefined;
  }

  getSearchHistory(): readonly string[] {
    return this.searchHistory;
  }

  getCommandHistory(): readonly string[] {
    return this.commandHistory;
  }

  listNamedRegisters(): string[] {
    return [...this.registers.keys()];
  }

  listPopulated(): { name: string; preview: string }[] {
    const out: { name: string; preview: string }[] = [];
    for (const [name, vals] of this.registers.entries()) {
      const preview = (vals[0] ?? '').replace(/\n/g, '\\n').slice(0, 60);
      out.push({ name, preview });
    }
    return out;
  }

  private pushHistory(history: string[], value: string): void {
    const idx = history.indexOf(value);
    if (idx !== -1) history.splice(idx, 1);
    history.push(value);
    if (history.length > 100) history.shift();
  }
}
