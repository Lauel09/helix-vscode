import { describe, expect, it } from 'vitest';
import { buildHelixCommandCatalog } from '../src/core/catalog';
import { parseHelixConfigToml } from '../src/core/config';
import { createTestHarness } from './mock_host';

describe('Registers, Macros, Jumplist, Shell Piping, Commands & config.toml', () => {
  it('supports named registers, black-hole _, clipboard +, read-only %, #, .', async () => {
    const { host, keys } = createTestHarness('alpha beta gamma', { uri: 'file:///demo.rs' });

    // Yank "alpha" into register a
    await keys('e', '"', 'a', 'y');
    // Yank "beta" into register b
    await keys('w', 'e', '"', 'b', 'y');
    // Delete " beta" into black-hole _ doesn't overwrite register a or "
    await keys('"', '_', 'd');
    expect(host.doc.text).toBe('alpha gamma');

    // Paste from register a before the cursor (now on space before "gamma")
    await keys('"', 'a', 'P');
    expect(host.doc.text).toBe('alphaalpha gamma');

    // Yank to clipboard (+ via Space y)
    await keys('g', 'h', 'e', ' ', 'y');
    expect(host.clipboard).toBe('alphaalpha');

    // Read-only # register inserts 1-based selection indices across multi-cursors!
    const hMulti = createTestHarness('x\nx\nx');
    hMulti.host.promptQueue.push('x');
    await hMulti.keys('%', 's', '"', '#', 'R');
    expect(hMulti.host.doc.text).toBe('1\n2\n3');
  });

  it('records and replays macros (Q / q) with counts and named registers', async () => {
    const { host, keys } = createTestHarness('one\ntwo\nthree\nfour');

    // Record macro into register a: select word end, uppercase, move down, goto line start
    await keys('"', 'a', 'Q', 'e', 'A-`', 'j', 'g', 'h', 'Q');
    expect(host.doc.text).toBe('ONE\ntwo\nthree\nfour');

    // Replay macro 3 times from register a
    await keys('3', '"', 'a', 'q');
    expect(host.doc.text).toBe('ONE\nTWO\nTHREE\nFOUR');
  });

  it('tracks jumplist checkpoints (Ctrl-s, Ctrl-o, Ctrl-i)', async () => {
    const { host, keys } = createTestHarness('line1\nline2\nline3\nline4\nline5');
    await keys('C-s'); // save line 1
    await keys('3', 'G'); // auto-saves line 1, jumps to line 3
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(2);

    await keys('5', 'G'); // auto-saves line 3, jumps to line 5
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(4);

    await keys('C-o'); // back to line 3
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(2);

    await keys('C-o'); // back to line 1
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(0);

    await keys('C-i'); // forward to line 3
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(2);
  });

  it('supports shell pipe (|), insert-output (!), append-output (Alt-!), keep-pipe ($)', async () => {
    const { host, keys } = createTestHarness('hello\nworld');
    host.shellHandler = (cmd, stdin) => {
      if (cmd === 'upper') return { stdout: (stdin ?? '').toUpperCase(), stderr: '', exitCode: 0 };
      if (cmd === 'date') return { stdout: '2026', stderr: '', exitCode: 0 };
      if (cmd === 'has-o') return { stdout: '', stderr: '', exitCode: stdin?.includes('O') ? 0 : 1 };
      return { stdout: '', stderr: '', exitCode: 0 };
    };

    // Split into 2 line selections and pipe through `upper`
    await keys('%', 'A-s');
    host.promptQueue.push('upper');
    await keys('|');
    expect(host.doc.text).toBe('HELLO\nWORLD');

    // Keep only selections returning exitCode 0
    host.promptQueue.push('has-o');
    await keys('$');
    expect(host.selections.length).toBe(2);

    // Append output after primary selection
    await keys(',', 'A-!');
    // Note: promptQueue empty => no-op; now queue 'date'
    host.promptQueue.push('date');
    await keys('A-!');
    expect(host.doc.text).toBe('HELLO2026\nWORLD');
  });

  it('parses Helix config.toml and executes custom keybindings & command chains', async () => {
    const toml = `
[editor]
line-number = "relative"
text-width = 100

[editor.search]
smart-case = false
wrap-around = true

[keys.normal]
X = ["extend_line_below", "delete_selection"]
"C-s" = ":write"

[keys.insert]
j = { k = "normal_mode" }
`;
    const cfg = parseHelixConfigToml(toml);
    expect(cfg.lineNumber).toBe('relative');
    expect(cfg.textWidth).toBe(100);
    expect(cfg.smartCaseSearch).toBe(false);

    const { host, engine, keys } = createTestHarness('line1\nline2\n', { config: cfg });
    // Custom command array on X: select line + delete!
    await keys('X');
    expect(host.doc.text).toBe('line2\n');

    // Custom `:write` binding on C-s
    await keys('C-s');
    expect(host.executedHostCommands.some((c) => c.command === 'typable:write')).toBe(true);

    // Custom `jk` escape chord in Insert mode!
    await keys('i');
    expect(engine.mode).toBe('insert');
    await keys('j', 'k');
    expect(engine.mode).toBe('normal');
  });

  it('populates Helix command palette catalog (Space ?) and chains Space -> Window minor modes', async () => {
    const catalog = buildHelixCommandCatalog();
    expect(catalog.length).toBeGreaterThan(120);
    expect(catalog[0].name).toBe('no_op');

    const moveLeft = catalog.find((c) => c.name === 'move_char_left');
    expect(moveLeft?.bindings).toContain('h');
    expect(moveLeft?.bindings).toContain('<left>');

    const filePicker = catalog.find((c) => c.name === 'file_picker');
    expect(filePicker?.bindings).toContain('Space f');

    const sortCmd = catalog.find((c) => c.name === ':sort');
    expect(sortCmd?.kind).toBe('typable');

    // Verify Space -> ? invokes command_palette, and Space -> w chains into window minor mode
    const { host, engine, keys } = createTestHarness('hello');
    await keys(' ');
    expect(engine.minorMode).toBe('space');
    await keys('?');
    expect(engine.minorMode).toBeNull();
    expect(host.executedHostCommands.some((c) => c.command === 'command_palette')).toBe(true);

    await keys(' ', 'w');
    expect(engine.minorMode).toBe('window');
    await keys('v');
    expect(engine.minorMode).toBeNull();
    expect(host.executedHostCommands.some((c) => c.command === 'vsplit')).toBe(true);
  });

  it('unifies default register with system clipboard (v+y, Space+y, external paste, and multi-cursor)', async () => {
    const { host, engine, keys } = createTestHarness('hello world');

    // Visual/Select + y writes directly to OS clipboard and returns to Normal
    await keys('v', 'e', 'y');
    expect(engine.mode).toBe('normal');
    expect(host.clipboard).toBe('hello');

    // Visual/Select + Space y also writes to OS clipboard and returns to Normal
    await keys('f', 'w', ';', 'v', 'e', ' ', 'y');
    expect(engine.mode).toBe('normal');
    expect(host.clipboard).toBe('world');

    // External clipboard copy (e.g. from terminal) is immediately pasted by plain `p`
    host.clipboard = ' CLAUDE';
    await keys('g', 'l', 'p');
    expect(host.doc.text).toBe('hello world CLAUDE');

    // Multi-cursor yank & paste preserves per-selection values
    const hMulti = createTestHarness('aaa bbb');
    hMulti.host.promptQueue.push('\\w+');
    await hMulti.keys('%', 's', 'y', 'p');
    expect(hMulti.host.doc.text).toBe('aaaaaa bbbbbb');
  });

  it('supports Space G DAP debug minor mode and Git hunk actions', async () => {
    const { host, engine, keys } = createTestHarness('const x = 1;\nconst y = 2;');
    await keys(' ', 'G');
    expect(engine.minorMode).toBe('debug');
    await keys('b');
    await keys(' ', 'G', 'c');
    await keys(' ', 'G', 's');
    await keys(' ', 'G', 'n');
    await keys(' ', 'G', 'o');
    await keys(' ', 'G', 'q');
    await keys(' ', 'G', 'v');

    await keys(' ', 'H', 's');
    await keys(' ', 'H', 'r');
    await keys(' ', 'H', 'p');
    await keys(']', 'h');

    expect(host.executedHostCommands.map((c) => c.command)).toEqual([
      'dap_toggle_breakpoint',
      'dap_continue',
      'dap_step_in',
      'dap_step_over',
      'dap_step_out',
      'dap_stop',
      'dap_variables',
      'git_stage_hunk',
      'git_revert_hunk',
      'git_diff_hunk',
      'git_diff_hunk',
    ]);
  });

  it('supports :yank-diagnostic, :clipboard-yank-join, and cancellable :pipe/:sh', async () => {
    const { host, engine, keys } = createTestHarness('alpha beta\ngamma delta');
    host.diagnosticsByLine.set(0, ['[ts] Cannot find name alpha']);

    await engine.executeCommandLine('yank-diagnostic');
    expect(host.clipboard).toBe('[ts] Cannot find name alpha');

    // Multi-selection :clipboard-yank-join
    await keys('%');
    host.promptQueue.push('\\w+');
    await keys('s');
    await engine.executeCommandLine('clipboard-yank-join ,');
    expect(host.clipboard).toBe('alpha,beta,gamma,delta');

    // Cancellable :pipe leaves document unchanged
    host.shellHandler = () => ({ stdout: 'IGNORED', stderr: '', exitCode: 130, cancelled: true });
    await engine.executeCommandLine('pipe tr a-z A-Z');
    expect(host.doc.text).toBe('alpha beta\ngamma delta');
    expect(engine.getStatus().message).toContain('cancelled');
  });
});
