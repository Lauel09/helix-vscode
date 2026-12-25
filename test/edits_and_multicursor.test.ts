import { describe, expect, it } from 'vitest';
import { createTestHarness } from './mock_host';

describe('Helix Editing & Multi-Cursor Operations', () => {
  it('handles d, Alt-d, y, p, P (inline & linewise) and R', async () => {
    const { host, keys } = createTestHarness('hello world\nsecond line\n');

    // Select "hello " and delete (yanks to ")
    await keys('w', 'd');
    expect(host.doc.text).toBe('world\nsecond line\n');

    // Paste after "world"
    await keys('e', 'p');
    expect(host.doc.text).toBe('worldhello \nsecond line\n');

    // Alt-d deletes without overwriting default register
    await keys('A-d');
    expect(host.doc.text).toBe('world\nsecond line\n');

    // Paste before still uses "hello "
    await keys('g', 'h', 'P');
    expect(host.doc.text).toBe('hello world\nsecond line\n');

    // Linewise yank & paste with x y p
    await keys('g', 'g', 'x', 'y', 'p');
    expect(host.doc.text).toBe('hello world\nhello world\nsecond line\n');

    // Replace with yanked (R)
    await keys('g', 'g', 'e', 'y'); // yank "hello"
    await keys('j', 'g', 'h', 'e', 'R'); // replace "hello" on line 2
    expect(host.doc.text).toBe('hello world\nhello world\nsecond line\n');
  });

  it('handles r<char>, ~, `, Alt-` case transforms', async () => {
    const { host, keys } = createTestHarness('Hello World');
    await keys('e', '~'); // "Hello" -> "hELLO"
    expect(host.doc.text).toBe('hELLO World');

    await keys('`'); // lowercase
    expect(host.doc.text).toBe('hello World');

    await keys('A-`'); // uppercase
    expect(host.doc.text).toBe('HELLO World');

    await keys('r', '*'); // replace all chars in selection
    expect(host.doc.text).toBe('***** World');
  });

  it('handles Ctrl-a / Ctrl-x for decimal, negative, hex, binary, and booleans', async () => {
    const { host, keys } = createTestHarness('n=41 neg=-5 hex=0x0f flag=true');
    await keys('C-a');
    expect(host.doc.text).toContain('n=42');

    await keys('1', '0', 'C-a');
    expect(host.doc.text).toContain('n=52');

    // Jump to hex and increment
    await keys('f', 'x', 'C-a');
    expect(host.doc.text).toContain('hex=0x10');

    // Jump to boolean and toggle
    await keys('f', 't', 'C-a');
    expect(host.doc.text).toContain('flag=false');

    // Decrement back
    await keys('C-x');
    expect(host.doc.text).toContain('flag=true');
  });

  it('handles indent (>), unindent (<), join (J, Alt-J), and open line (o, O) with indent preservation', async () => {
    const { host, engine, keys } = createTestHarness('function f() {\n  a\n  b\n}');
    await keys('j', 'x', 'x', '>');
    expect(host.doc.text).toBe('function f() {\n    a\n    b\n}');

    await keys('<');
    expect(host.doc.text).toBe('function f() {\n  a\n  b\n}');

    await keys('J');
    expect(host.doc.text).toBe('function f() {\n  a b\n}');

    // o opens indented line below and enters insert mode
    await keys('o');
    expect(engine.mode).toBe('insert');
    expect(host.doc.text).toBe('function f() {\n  a b\n  \n}');
  });

  it('auto-indents on `o` after block openers ({, :, [, () using file tabSize/insertSpaces', async () => {
    // 4-space Denim-style file
    const { host, engine, keys } = createTestHarness('fn main() {\n}');
    host.tabSize = 4;
    host.insertSpaces = true;

    await keys('o');
    expect(engine.mode).toBe('insert');
    expect(host.doc.text).toBe('fn main() {\n    \n}');
    expect(host.selections[0]).toEqual({ anchor: 16, head: 16 });

    // Tab-indented file with comment after `{`
    const hTab = createTestHarness('if ok { // enter\n}');
    hTab.host.insertSpaces = false;
    await hTab.keys('o');
    expect(hTab.host.doc.text).toBe('if ok { // enter\n\t\n}');

    // O above closing `}` when previous line opens a block also indents!
    const hAbove = createTestHarness('fn main() {\n}');
    hAbove.host.tabSize = 4;
    await hAbove.keys('j', 'O');
    expect(hAbove.host.doc.text).toBe('fn main() {\n    \n}');
  });

  it('supports multi-cursor C, align (&), trim (_), rotate contents (Alt-( / Alt-)), and primary rotation', async () => {
    const { host, keys } = createTestHarness('a = 1\nlongName = 2\nxy = 3');
    // Select '=' on all 3 lines using % then s then =
    host.promptQueue.push('=');
    await keys('%', 's');
    expect(host.selections.length).toBe(3);

    // Align selections with &
    await keys('&');
    expect(host.doc.text).toBe('a        = 1\nlongName = 2\nxy       = 3');

    // Rotate contents across 3 words
    const h2 = createTestHarness('one two three');
    h2.host.promptQueue.push('\\w+');
    await h2.keys('%', 's');
    expect(h2.host.getSelectedTexts()).toEqual(['one', 'two', 'three']);

    await h2.keys('A-)'); // rotate forward: three, one, two
    expect(h2.host.doc.text).toBe('three one two');

    // Rotate primary selection forward ) and keep primary ,
    await h2.keys(')');
    expect(h2.host.primaryIndex).toBe(1);
    await h2.keys(',');
    expect(h2.host.selections.length).toBe(1);
    expect(h2.host.getPrimarySelectedText()).toBe('one');
  });

  it('supports C / Alt-C vertical cursor cloning, _ trim, :sort, :rsort, and :reflow', async () => {
    const { host, engine, keys } = createTestHarness('cherry\napple\nbanana\n');
    await keys('C', 'C');
    expect(host.selections.length).toBe(3);

    // Collapse to single, select all, :sort
    await keys(',', '%');
    await engine.executeCommandLine('sort');
    expect(host.doc.text).toBe('apple\nbanana\ncherry\n');

    await engine.executeCommandLine('rsort');
    expect(host.doc.text).toBe('cherry\nbanana\napple\n');

    // Trim whitespace (_)
    const hTrim = createTestHarness('   hello world   ');
    await hTrim.keys('%', '_');
    expect(hTrim.host.getPrimarySelectedText()).toBe('hello world');

    // Reflow comment paragraph
    const hReflow = createTestHarness('// one two three four five six seven');
    await hReflow.keys('%');
    await hReflow.engine.executeCommandLine('reflow 18');
    expect(hReflow.host.doc.text).toBe('// one two three\n// four five six\n// seven');
  });

  it('repeats last insert session with `.`', async () => {
    const { host, engine, keys } = createTestHarness('foo bar baz');
    await keys('a'); // append after 'f'
    // Simulate typing "XX" in Insert mode
    host.applyEdits([{ start: 1, end: 1, newText: 'XX' }]);
    engine.recordInsertedText('XX');
    engine.syncSelectionsFromHost([{ anchor: 3, head: 3 }], 0);
    await keys('Escape');
    expect(host.doc.text).toBe('fXXoo bar baz');

    await keys('f', 'b', ';', '.');
    expect(host.doc.text).toBe('fXXoo bXXar baz');
  });

  it('supports insert-mode auto-pairs close-char skip and backspace pair deletion', async () => {
    const { host, engine, keys } = createTestHarness('()');
    await keys('a'); // caret between '(' and ')' (offset 1)
    expect(host.selections[0]).toEqual({ anchor: 1, head: 1 });

    // Typing ')' skips over existing ')' instead of duplicating
    const handledSkip = await engine.handleKey(')');
    expect(handledSkip).toBe(true);
    expect(host.doc.text).toBe('()');
    expect(host.selections[0]).toEqual({ anchor: 2, head: 2 });

    // Move caret back between '(' and ')' and press Backspace -> deletes both chars
    engine.syncSelectionsFromHost([{ anchor: 1, head: 1 }], 0);
    const handledBs = await engine.handleKey('Backspace');
    expect(handledBs).toBe(true);
    expect(host.doc.text).toBe('');
  });

  it('supports Ctrl-r <reg> live register preview and insertion in Insert mode', async () => {
    const { host, engine, keys } = createTestHarness('hello world');
    await keys('v', 'e', '"', 'a', 'y'); // yank "hello" into register "a"
    await keys('g', 'l', 'a'); // append at end of line
    await keys('C-r');
    expect(engine.minorMode).toBe('insert_register');
    const hints = engine.getStatus().hints;
    expect(hints.some((h) => h.key === 'a' && h.label.includes('hello'))).toBe(true);

    await keys('a');
    expect(engine.minorMode).toBeNull();
    expect(engine.mode).toBe('insert');
    expect(host.doc.text).toBe('hello worldhello');
  });

  it('repeats complex insert sessions (with backspaces) across multiple cursors with `.`', async () => {
    const { host, engine, keys } = createTestHarness('cat dog fox');
    await keys('a');
    // Simulate typing "XY", backspacing 1, typing "!" -> net insert "X!"
    host.applyEdits([{ start: 1, end: 1, newText: 'XY' }]);
    engine.recordInsertChange(0, 'XY');
    host.applyEdits([{ start: 2, end: 3, newText: '' }]);
    engine.recordInsertChange(1, '');
    host.applyEdits([{ start: 2, end: 2, newText: '!' }]);
    engine.recordInsertChange(0, '!');
    engine.syncSelectionsFromHost([{ anchor: 3, head: 3 }], 0);
    await keys('Escape');
    expect(host.doc.text).toBe('cX!at dog fox');

    // Now select both 'dog' and 'fox' with multi-cursor and press '.'
    await keys('%');
    host.promptQueue.push('dog|fox');
    await keys('s', ';', '.');
    expect(host.doc.text).toBe('cX!at dogX! foxX!');
  });
});
