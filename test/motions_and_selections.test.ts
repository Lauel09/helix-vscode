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
});
