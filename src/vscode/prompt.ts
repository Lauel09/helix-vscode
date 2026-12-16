import * as vscode from 'vscode';
import { completeCommandName } from '../core/commands';
import { TextDocumentModel } from '../core/document';
import { findAllMatches } from '../core/search';
import { PromptRequest } from '../core/types';
import { HelixUI } from './ui';

/**
 * Interactive VS Code prompt UI for Helix `:`, `/`, `?`, `s`, `S`, `K`, `Alt-K`, `|`, `!`, `$`.
 * Features:
 * - Command QuickPick with live fuzzy completion of all Helix typable commands & aliases
 * - Live regex search highlighting & viewport preview as you type!
 */
export async function openHelixPrompt(
  request: PromptRequest,
  ui: HelixUI,
  options: {
    smartCase: boolean;
    searchHistory: readonly string[];
    commandHistory: readonly string[];
  },
): Promise<string | undefined> {
  if (request.kind === 'command') {
    return openCommandPrompt(request, options.commandHistory);
  }

  if (request.kind === 'search_forward' || request.kind === 'search_backward') {
    return openLiveSearchPrompt(request, ui, options.smartCase);
  }

  return vscode.window.showInputBox({
    prompt: `${request.prefix} ${request.placeholder}`,
    placeHolder: request.placeholder,
    value: request.initialValue ?? '',
    ignoreFocusOut: false,
  });
}

function openCommandPrompt(
  request: PromptRequest,
  history: readonly string[],
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick<vscode.QuickPickItem & { cmdValue: string }>();
    qp.title = 'Helix Command Line (:)';
    qp.placeholder = request.placeholder;
    qp.matchOnDescription = true;
    qp.matchOnDetail = false;

    const buildItems = (val: string) => {
      const trimmed = val.trim();
      const firstWord = trimmed.split(/\s+/)[0] ?? '';
      const hasArgs = /\s/.test(trimmed);

      const items: (vscode.QuickPickItem & { cmdValue: string })[] = [];

      // If user typed arguments or a bare line number, put raw execution first
      if (trimmed.length > 0 && (hasArgs || /^\d+$/.test(trimmed) || trimmed.startsWith('!'))) {
        items.push({
          label: `:${trimmed}`,
          description: 'Run command',
          cmdValue: trimmed,
          alwaysShow: true,
        });
      }

      // Matching commands from Helix catalog
      const matches = completeCommandName(firstWord.replace(/!$/, ''));
      for (const spec of matches) {
        const aliases = spec.aliases.length > 0 ? ` (${spec.aliases.map((a) => ':' + a).join(', ')})` : '';
        items.push({
          label: `:${spec.name}${aliases}`,
          description: spec.description,
          cmdValue: hasArgs ? trimmed : spec.name,
        });
      }

      // Recent command history when empty
      if (trimmed.length === 0 && history.length > 0) {
        for (let i = history.length - 1; i >= Math.max(0, history.length - 5); i--) {
          items.push({
            label: `$(history) :${history[i]}`,
            description: 'Recent command',
            cmdValue: history[i],
          });
        }
      }

      return items;
    };

    qp.items = buildItems('');
    qp.onDidChangeValue((val) => {
      qp.items = buildItems(val);
    });

    let settled = false;
    qp.onDidAccept(() => {
      settled = true;
      const typed = qp.value.trim();
      const selected = qp.selectedItems[0];
      // If user typed full args or exact alias like `wq`, honor typed text unless selecting a command name
      const result =
        typed.length > 0 && (/\s/.test(typed) || /^\d+$/.test(typed) || typed.startsWith('!') || typed.endsWith('!'))
          ? typed
          : selected?.cmdValue ?? typed;
      qp.hide();
      resolve(result || undefined);
    });

    qp.onDidHide(() => {
      if (!settled) resolve(undefined);
      qp.dispose();
    });

    qp.show();
  });
}

function openLiveSearchPrompt(
  request: PromptRequest,
  ui: HelixUI,
  smartCase: boolean,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const editor = vscode.window.activeTextEditor;
    const originalVisibleRange = editor?.visibleRanges[0];
    const doc = editor ? new TextDocumentModel(editor.document.getText()) : null;

    const box = vscode.window.createInputBox();
    box.title = request.kind === 'search_forward' ? 'Helix Search (/)' : 'Helix Reverse Search (?)';
    box.prompt = `${request.prefix} Enter regex pattern`;
    box.placeholder = request.placeholder;

    box.onDidChangeValue((val) => {
      if (!editor || !doc) return;
      if (!val) {
        ui.clearSearchPreview(editor);
        box.validationMessage = undefined;
        return;
      }
      const matches = findAllMatches(doc, val, smartCase);
      ui.setSearchPreview(editor, matches);
      if (matches.length > 0) {
        box.validationMessage = undefined;
        // Peek first match after (or before) cursor using O(log M) binary search
        const cursorOffset = editor.document.offsetAt(editor.selection.active);
        let peek = matches[0];
        if (request.kind === 'search_forward') {
          let lo = 0;
          let hi = matches.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (matches[mid].start < cursorOffset) lo = mid + 1;
            else hi = mid;
          }
          peek = lo < matches.length ? matches[lo] : matches[0];
        } else {
          let lo = 0;
          let hi = matches.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (matches[mid].start <= cursorOffset) lo = mid + 1;
            else hi = mid;
          }
          peek = lo > 0 ? matches[lo - 1] : matches[matches.length - 1];
        }
        const pos = editor.document.positionAt(peek.start);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      } else {
        box.validationMessage = {
          message: 'No matches',
          severity: vscode.InputBoxValidationSeverity.Info,
        };
      }
    });

    let settled = false;
    box.onDidAccept(() => {
      settled = true;
      const val = box.value;
      ui.clearSearchPreview(editor);
      box.hide();
      resolve(val || undefined);
    });

    box.onDidHide(() => {
      ui.clearSearchPreview(editor);
      if (!settled) {
        if (editor && originalVisibleRange) {
          editor.revealRange(originalVisibleRange);
        }
        resolve(undefined);
      }
      box.dispose();
    });

    box.show();
  });
}
