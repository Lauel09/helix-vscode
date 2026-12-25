/**
 * Helix Typable Command (`:`) Parser & Command Catalog (`docs.helix-editor.com/commands.html`).
 */

export interface ParsedCommand {
  name: string;
  canonical: string;
  force: boolean;
  rawArgs: string;
  args: string[];
}

export interface CommandSpec {
  name: string;
  aliases: string[];
  description: string;
  takesArgs?: boolean;
}

export const TYPABLE_COMMANDS: readonly CommandSpec[] = [
  { name: 'write', aliases: ['w'], description: 'Write changes to disk (optional path)', takesArgs: true },
  { name: 'write-all', aliases: ['wa'], description: 'Write all modified buffers' },
  { name: 'update', aliases: ['u'], description: 'Write buffer if modified' },
  { name: 'quit', aliases: ['q'], description: 'Close current editor' },
  { name: 'quit-all', aliases: ['qa'], description: 'Close all editors' },
  { name: 'write-quit', aliases: ['wq', 'x'], description: 'Write and close current editor' },
  { name: 'write-quit-all', aliases: ['wqa', 'xa'], description: 'Write all and close all editors' },
  { name: 'write-buffer-close', aliases: ['wbc'], description: 'Write and close current buffer' },
  { name: 'buffer-close', aliases: ['bc', 'bclose'], description: 'Close current buffer' },
  { name: 'buffer-close-others', aliases: ['bco', 'bcloseother'], description: 'Close all other buffers' },
  { name: 'buffer-close-all', aliases: ['bca', 'bcloseall'], description: 'Close all buffers' },
  { name: 'buffer-next', aliases: ['bn', 'bnext'], description: 'Go to next buffer' },
  { name: 'buffer-previous', aliases: ['bp', 'bprev'], description: 'Go to previous buffer' },
  { name: 'open', aliases: ['o', 'edit', 'e'], description: 'Open file', takesArgs: true },
  { name: 'new', aliases: ['n'], description: 'Create new scratch buffer' },
  { name: 'vsplit', aliases: ['vs'], description: 'Open vertical split (optional file)', takesArgs: true },
  { name: 'hsplit', aliases: ['hs', 'sp'], description: 'Open horizontal split (optional file)', takesArgs: true },
  { name: 'format', aliases: ['fmt'], description: 'Format document via LSP/formatter' },
  { name: 'sort', aliases: [], description: 'Sort selections (or lines in selection)' },
  { name: 'rsort', aliases: [], description: 'Reverse-sort selections (or lines)' },
  { name: 'reflow', aliases: [], description: 'Hard-wrap selections to text width', takesArgs: true },
  { name: 'pipe', aliases: [], description: 'Pipe selections through shell and replace', takesArgs: true },
  { name: 'pipe-to', aliases: [], description: 'Pipe selections to shell ignoring output', takesArgs: true },
  { name: 'insert-output', aliases: [], description: 'Insert shell command output before selections', takesArgs: true },
  { name: 'append-output', aliases: [], description: 'Append shell command output after selections', takesArgs: true },
  { name: 'run-shell-command', aliases: ['sh', '!'], description: 'Run a shell command', takesArgs: true },
  { name: 'goto', aliases: ['g'], description: 'Go to line number', takesArgs: true },
  { name: 'indent-style', aliases: [], description: 'Set indent style (t or 1-16 spaces)', takesArgs: true },
  { name: 'line-ending', aliases: [], description: 'Set line ending (lf or crlf)', takesArgs: true },
  { name: 'set-language', aliases: ['lang'], description: 'Set document language mode', takesArgs: true },
  { name: 'theme', aliases: [], description: 'Switch color theme', takesArgs: true },
  { name: 'earlier', aliases: ['ear'], description: 'Jump backward in undo history', takesArgs: true },
  { name: 'later', aliases: [], description: 'Jump forward in undo history', takesArgs: true },
  { name: 'reload', aliases: ['rl'], description: 'Revert/reload current file from disk' },
  { name: 'reload-all', aliases: ['rla'], description: 'Reload all open files' },
  { name: 'config-reload', aliases: [], description: 'Reload Helix settings & config.toml' },
  { name: 'config-open', aliases: [], description: 'Open Helix config.toml' },
  { name: 'clipboard-yank', aliases: [], description: 'Yank selections to system clipboard' },
  { name: 'clipboard-yank-join', aliases: ['cyj'], description: 'Join selections and yank to system clipboard', takesArgs: true },
  { name: 'yank-diagnostic', aliases: ['yd'], description: 'Yank diagnostics at cursor line to register' },
  { name: 'git-stage-hunk', aliases: [], description: 'Stage current git hunk' },
  { name: 'git-revert-hunk', aliases: [], description: 'Revert/reset current git hunk' },
  { name: 'git-diff-hunk', aliases: [], description: 'Show inline diff preview for current git hunk' },
  { name: 'clipboard-paste-after', aliases: [], description: 'Paste system clipboard after selections' },
  { name: 'clipboard-paste-before', aliases: [], description: 'Paste system clipboard before selections' },
  { name: 'clipboard-paste-replace', aliases: [], description: 'Replace selections with system clipboard' },
  { name: 'set-option', aliases: ['set'], description: 'Set a runtime Helix option', takesArgs: true },
  { name: 'toggle-option', aliases: ['toggle'], description: 'Toggle a boolean Helix option', takesArgs: true },
  { name: 'get-option', aliases: ['get'], description: 'Show a runtime Helix option', takesArgs: true },
  { name: 'lsp-restart', aliases: [], description: 'Restart language server' },
  { name: 'echo', aliases: [], description: 'Display message in status bar', takesArgs: true },
  { name: 'reverse-selection-contents', aliases: [], description: 'Reverse order of selection contents' },
  { name: 'noop', aliases: [], description: 'Do nothing' },
];

const ALIAS_TO_CANONICAL = new Map<string, string>();
for (const spec of TYPABLE_COMMANDS) {
  ALIAS_TO_CANONICAL.set(spec.name, spec.name);
  for (const a of spec.aliases) {
    ALIAS_TO_CANONICAL.set(a, spec.name);
  }
}

export function parseCommandLine(input: string): ParsedCommand | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Bare number `:42` => goto line 42 (Helix & Vim ergonomics)
  if (/^\d+$/.test(trimmed)) {
    return {
      name: trimmed,
      canonical: 'goto',
      force: false,
      rawArgs: trimmed,
      args: [trimmed],
    };
  }

  // Handle `:!cmd` shorthand for shell command
  if (trimmed.startsWith('!')) {
    const rest = trimmed.slice(1).trim();
    return {
      name: '!',
      canonical: 'run-shell-command',
      force: false,
      rawArgs: rest,
      args: tokenizeArgs(rest),
    };
  }

  const spaceIdx = trimmed.search(/\s/);
  const head = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
  const rawArgs = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx).trim();

  const force = head.endsWith('!');
  const baseName = force ? head.slice(0, -1) : head;
  const canonical = ALIAS_TO_CANONICAL.get(baseName) ?? baseName;

  return {
    name: baseName,
    canonical,
    force,
    rawArgs,
    args: tokenizeArgs(rawArgs),
  };
}

export function tokenizeArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) args.push(cur);
  return args;
}

export function completeCommandName(prefix: string): CommandSpec[] {
  const p = prefix.trim().toLowerCase();
  if (!p) return [...TYPABLE_COMMANDS];
  return TYPABLE_COMMANDS.filter(
    (c) =>
      c.name.startsWith(p) ||
      c.aliases.some((a) => a.startsWith(p)),
  );
}
