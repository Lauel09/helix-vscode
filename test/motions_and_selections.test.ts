import { describe, expect, it } from 'vitest';
import { createTestHarness } from './mock_host';

describe('Helix Selection Model & Motions', () => {
  it('handles basic h/j/k/l movement and sticky column', async () => {
    const { host, keys } = createTestHarness('abcdef\nhi\n123456');
    expect(host.getPrimarySelectedText()).toBe('a');

    await keys('4', 'l');
    expect(host.getPrimarySelectedText()).toBe('e'); // col 4

    // Move down to shorter line "hi", then down to "123456" -> remembers col 4!
    await keys('j');
    expect(host.getPrimarySelectedText()).toBe('\n'); // end of "hi"
    await keys('j');
    expect(host.getPrimarySelectedText()).toBe('5'); // col 4 restored!

    await keys('2', 'h');
    expect(host.getPrimarySelectedText()).toBe('3');
  });

  it('implements Helix selection-creating word motions (w, e, b, W, E, B)', async () => {
    const { host, keys } = createTestHarness('foo bar-baz qux');
    await keys('w');
    expect(host.getPrimarySelectedText()).toBe('foo ');

    await keys('w');
    expect(host.getPrimarySelectedText()).toBe('bar');

    await keys('e');
    expect(host.getPrimarySelectedText()).toBe('-');

    await keys('b');
    expect(host.getPrimarySelectedText()).toBe('bar');

    // Long word W skips over punctuation
    await keys('g', 'h');
    await keys('w'); // "foo "
    await keys('W'); // "bar-baz "
    expect(host.getPrimarySelectedText()).toBe('bar-baz ');
  });

  it('supports subword motions (Alt-w, Alt-e, Alt-b) for camelCase and snake_case', async () => {
    const { host, keys } = createTestHarness('helloWorldFoo_bar');
    await keys('A-w');
    expect(host.getPrimarySelectedText()).toBe('hello');
    await keys('A-w');
    expect(host.getPrimarySelectedText()).toBe('World');
    await keys('A-w');
    expect(host.getPrimarySelectedText()).toBe('Foo_');
  });

  it('extends selections in Select mode (v) and pivots inclusively across anchor', async () => {
    const { host, engine, keys } = createTestHarness('abcdef');
    await keys('2', 'l'); // on 'c'
    expect(host.getPrimarySelectedText()).toBe('c');

    await keys('v', 'l', 'l'); // select 'cde'
    expect(engine.mode).toBe('select');
    expect(host.getPrimarySelectedText()).toBe('cde');

    // Move back past anchor ('c') to 'a' -> should keep 'c' included ('abc')!
    await keys('4', 'h');
    expect(host.getPrimarySelectedText()).toBe('abc');

    // Flip selection (Alt-;) & collapse (;)
    await keys('A-;');
    expect(host.selections[0].anchor).toBe(0);
    expect(host.selections[0].head).toBe(3);

    await keys(';');
    expect(host.getPrimarySelectedText()).toBe('c');

    await keys('Escape');
    expect(engine.mode).toBe('normal');
  });

  it('supports cross-line find/till (f, F, t, T) and repeat last motion (Alt-.)', async () => {
    const { host, keys } = createTestHarness('alpha\nbeta\ngamma');
    await keys('f', 't'); // finds 't' on line 2!
    expect(host.getPrimarySelectedText()).toBe('alpha\nbet');

    await keys('F', 'p');
    expect(host.getPrimarySelectedText()).toBe('pha\nbet');

    await keys('g', 'h');
    await keys('t', 'a'); // from 'a' (0) till next 'a' (4) -> selects "alph"
    expect(host.getPrimarySelectedText()).toBe('alph');

    await keys('A-.'); // repeat till 'a' -> next 'a' on line 2
    expect(host.getPrimarySelectedText()).toContain('\nbet');
  });

  it('implements Helix line selection (x, X, Alt-x) and goto motions (gh, gs, gl, gg, ge, G, g|)', async () => {
    const { host, keys } = createTestHarness('  first line\nsecond line\nthird line\n');
    await keys('x');
    expect(host.getPrimarySelectedText()).toBe('  first line\n');

    await keys('x');
    expect(host.getPrimarySelectedText()).toBe('  first line\nsecond line\n');

    await keys(';'); // collapse
    await keys('g', 's'); // first non-whitespace on line 2
    expect(host.getPrimarySelectedText()).toBe('s');

    await keys('g', 'g'); // top of file
    await keys('g', 's'); // first non-whitespace of line 1 ('f')
    expect(host.getPrimarySelectedText()).toBe('f');

    await keys('g', 'l'); // last char of line 1 ('e')
    expect(host.getPrimarySelectedText()).toBe('e');

    await keys('g', 'e'); // last non-empty line ("third line")
    expect(host.getPrimarySelectedText()).toBe('t');

    await keys('2', 'G'); // line 2
    expect(host.getPrimarySelectedText()).toBe('s');

    await keys('4', 'g', '|'); // col 4 (1-based) -> 'o' of "second"
    expect(host.getPrimarySelectedText()).toBe('o');
  });

  it('supports paragraph navigation ([p, ]p) and select all (%)', async () => {
    const { host, keys } = createTestHarness('para1 a\npara1 b\n\npara2 a\n\npara3 a');
    await keys(']', 'p');
    expect(host.getPrimarySelectedText()).toBe('\n'); // blank line or para2 start
    await keys(']', 'p');
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBeGreaterThanOrEqual(3);

    await keys('%');
    expect(host.getPrimarySelectedText()).toBe('para1 a\npara1 b\n\npara2 a\n\npara3 a');
  });

  it('moves past `.` in `install.den` with `w`, repeats `W` across lines, and repeats `b` all the way back', async () => {
    const text = [
      '//   denim run editor/install.den -- --os macos --editor vscodium',
      '//   denim run editor/install.den -- --help',
    ].join('\n');
    const { host, engine, keys } = createTestHarness(text);

    // Place cursor precisely on `.` in `install.den` on line 1
    const dotOffset = text.indexOf('.');
    engine.syncSelectionsFromHost([{ anchor: dotOffset, head: dotOffset }], 0);
    expect(host.doc.charAt(dotOffset)).toBe('.');

    // Pressing `w` on `.` MUST move forward to `den ` (not get stuck on `.`!)
    await keys('w');
    expect(host.getPrimarySelectedText()).toBe('den ');

    await keys('w');
    expect(host.getPrimarySelectedText()).toBe('-- ');

    await keys('w');
    expect(host.getPrimarySelectedText()).toBe('--');

    await keys('w');
    expect(host.getPrimarySelectedText()).toBe('os ');

    // Repeated `W` marches smoothly across entire line AND across newline into line 2!
    await keys('g', 'g');
    const longWords: string[] = [];
    for (let i = 0; i < 16; i++) {
      await keys('W');
      longWords.push(host.getPrimarySelectedText());
    }
    expect(longWords).toContain('editor/install.den ');
    expect(longWords).toContain('vscodium');
    expect(longWords).toContain('--help');

    // Repeated `b` marches continuously all the way back to offset 0 without getting stuck!
    let prevHead = host.selections[0].head;
    let steps = 0;
    while (host.selections[0].head > 0 && steps < 40) {
      await keys('b');
      expect(host.selections[0].head).toBeLessThan(prevHead);
      prevHead = host.selections[0].head;
      steps++;
    }
    expect(host.selections[0].head).toBe(0);
  });

  it('binds H and L to previous/next tab by default', async () => {
    const { host, keys } = createTestHarness('hello');
    await keys('H', 'L');
    expect(host.executedHostCommands.map((c) => c.command)).toEqual([
      'goto_previous_buffer',
      'goto_next_buffer',
    ]);
  });

  it('supports gw 2-char jump labels in normal and select mode', async () => {
    const { host, engine, keys } = createTestHarness('alpha beta gamma\ndelta epsilon');
    await keys('g', 'w');
    expect(engine.minorMode).toBe('goto_word');
    expect(host.activeJumpLabels.length).toBe(5);
    const gammaTarget = host.activeJumpLabels.find((t) => host.doc.slice(t.start, t.end) === 'gamma')!;
    expect(gammaTarget).toBeDefined();

    // Type first label char -> filters labels
    await keys(gammaTarget.label[0]);
    expect(engine.minorMode).toBe('goto_word');
    expect(host.jumpLabelPrefix).toBe(gammaTarget.label[0]);

    // Type second label char -> jumps to gamma and clears labels
    await keys(gammaTarget.label[1]);
    expect(engine.minorMode).toBeNull();
    expect(host.activeJumpLabels.length).toBe(0);
    expect(host.selections[0].anchor).toBe(gammaTarget.start);

    // Select mode gw extends selection
    await keys('v', 'g', 'w');
    const epsTarget = host.activeJumpLabels.find((t) => host.doc.slice(t.start, t.end) === 'epsilon')!;
    await keys(epsTarget.label[0], epsTarget.label[1]);
    expect(host.getPrimarySelectedText()).toBe('gamma\ndelta e');
  });

  it('uses visual wrapped line movement for j/k and logical line movement for gj/gk', async () => {
    const { host, keys } = createTestHarness('0123456789abcdefghij\nsecond line');
    // Simulate soft wrap at column 10
    host.visualMoveHandler = (ranges, _p, delta) =>
      ranges.map((r) => Math.max(0, Math.min(20, r.anchor + delta * 10)));

    await keys('j');
    expect(host.selections[0].anchor).toBe(10); // moved to wrapped visual line on logical line 0
    await keys('k');
    expect(host.selections[0].anchor).toBe(0); // moved back up visually

    // gj/gk always use logical lines
    await keys('g', 'j');
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(1);
    await keys('g', 'k');
    expect(host.doc.positionAt(host.selections[0].anchor).line).toBe(0);
  });

  it('ensures selections forward with Alt-: (A-:)', async () => {
    const { host, keys } = createTestHarness('hello world');
    await keys('w', 'A-;'); // backward selection
    expect(host.selections[0].head).toBeLessThan(host.selections[0].anchor);
    await keys('A-:');
    expect(host.selections[0].head).toBeGreaterThan(host.selections[0].anchor);
  });
});
