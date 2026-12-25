import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  parseHelixConfigToml,
  parseHelixLanguagesToml,
  resolveLanguageConfig,
} from '../src/core/config';
import { parseTimeSpec, UndoTree } from '../src/core/history';
import { createTestHarness } from './mock_host';

describe('Branching & Time-based Undo History', () => {
  it('parses step counts and time specifications for :earlier / :later', () => {
    expect(parseTimeSpec(undefined)).toEqual({ value: 1, isTime: false });
    expect(parseTimeSpec('3')).toEqual({ value: 3, isTime: false });
    expect(parseTimeSpec('10s')).toEqual({ value: 10_000, isTime: true });
    expect(parseTimeSpec('5m')).toEqual({ value: 300_000, isTime: true });
    expect(parseTimeSpec('2h')).toEqual({ value: 7_200_000, isTime: true });
    expect(parseTimeSpec('1d')).toEqual({ value: 86_400_000, isTime: true });
    expect(parseTimeSpec('invalid')).toBeNull();
  });

  it('navigates across undo branches chronologically with earlier/later and time deltas', () => {
    const tree = new UndoTree();
    tree.record('v0', [{ anchor: 0, head: 1 }], 0, 1_000);
    tree.record('v1', [{ anchor: 0, head: 1 }], 0, 5_000);
    tree.record('v2', [{ anchor: 0, head: 1 }], 0, 10_000);
    // Branch off v1 -> v3
    expect(tree.undo(1)?.text).toBe('v1');
    tree.record('v3', [{ anchor: 0, head: 1 }], 0, 20_000);

    // Chronological earlier visits v2 (on the abandoned branch!) then v1 then v0
    expect(tree.earlier(1, false)?.text).toBe('v2');
    expect(tree.later(1, false)?.text).toBe('v3');

    // Time-based earlier: 15s before 20_000 => <= 5_000 => v1
    expect(tree.earlier(15_000, true)?.text).toBe('v1');
    // Time-based later: 10s after 5_000 => >= 15_000 => v3
    expect(tree.later(10_000, true)?.text).toBe('v3');
  });

  it('supports Alt-u, Alt-U, :earlier, and :later directly in HelixEngine', async () => {
    const { host, engine, keys } = createTestHarness('hello world');
    // Replace 'h' with 'H', then jump to 'w' and replace with 'W'
    await keys('r', 'H');
    expect(host.doc.text).toBe('Hello world');
    await keys('f', 'w', ';', 'r', 'W');
    expect(host.doc.text).toBe('Hello World');

    // Alt-u goes back one revision
    await keys('A-u');
    expect(host.doc.text).toBe('Hello world');

    // Alt-u again goes back to original
    await keys('A-u');
    expect(host.doc.text).toBe('hello world');

    // Alt-U goes forward
    await keys('A-U');
    expect(host.doc.text).toBe('Hello world');

    // :later 1 restores 'Hello World'
    await engine.executeCommandLine('later 1');
    expect(host.doc.text).toBe('Hello World');

    // :earlier 2 restores 'hello world'
    await engine.executeCommandLine('earlier 2');
    expect(host.doc.text).toBe('hello world');
  });
});

describe('Full config.toml & languages.toml parsing', () => {
  it('parses cursor-shape, soft-wrap, whitespace, indent-guides, inline-diagnostics, and statusline', () => {
    const toml = `
[editor]
line-number = "relative"
text-width = 100

[editor.cursor-shape]
normal = "block"
insert = "bar"
select = "underline"

[editor.soft-wrap]
enable = true
max-wrap = 25
wrap-at-text-width = true

[editor.whitespace]
render = "all"

[editor.indent-guides]
render = true
character = "▏"
skip-levels = 1

[editor.inline-diagnostics]
cursor-line = "warning"
other-lines = "error"

[editor.statusline]
left = ["mode", "spinner"]
center = ["file-name"]
right = ["diagnostics", "selections", "position"]
separator = "│"
`;
    const cfg = parseHelixConfigToml(toml, DEFAULT_CONFIG);
    expect(cfg.lineNumber).toBe('relative');
    expect(cfg.textWidth).toBe(100);
    expect(cfg.cursorShape).toEqual({ normal: 'block', insert: 'line', select: 'underline' });
    expect(cfg.softWrap).toEqual({ enable: true, maxWrap: 25, wrapAtTextWidth: true });
    expect(cfg.whitespace).toEqual({ render: 'all' });
    expect(cfg.indentGuides).toEqual({ render: true, character: '▏', skipLevels: 1 });
    expect(cfg.inlineDiagnostics).toEqual({ cursorLine: 'warning', otherLines: 'error' });
    expect(cfg.statusline?.separator).toBe('│');
    expect(cfg.statusline?.left).toEqual(['mode', 'spinner']);
  });

  it('parses languages.toml and resolves VS Code languageId aliases', () => {
    const langToml = `
[[language]]
name = "tsx"
file-types = ["tsx"]
text-width = 120
auto-format = true
comment-token = "//"
rulers = [100, 120]

[language.indent]
tab-width = 2
unit = "  "

[language.soft-wrap]
enable = true
`;
    const languages = parseHelixLanguagesToml(langToml);
    const cfg = { ...DEFAULT_CONFIG, languages };
    const resolved = resolveLanguageConfig(cfg, 'typescriptreact');
    expect(resolved).toBeDefined();
    expect(resolved?.tabWidth).toBe(2);
    expect(resolved?.textWidth).toBe(120);
    expect(resolved?.autoFormat).toBe(true);
    expect(resolved?.softWrap?.enable).toBe(true);
  });
});
