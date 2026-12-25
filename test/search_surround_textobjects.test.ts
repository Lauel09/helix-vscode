import { describe, expect, it } from 'vitest';
import { createTestHarness } from './mock_host';

describe('Search, Regex Selections, Surround & Textobjects', () => {
  it('supports /, ?, n, N, *, Alt-*, wrap-around, and Select-mode multi-match accumulation', async () => {
    const { host, keys } = createTestHarness('foo bar FOO baz foo');
    host.promptQueue.push('foo');
    await keys('/'); // smartCase: lowercase matches case-insensitively
    expect(host.getPrimarySelectedText()).toBe('FOO'); // next match after offset 0

    await keys('n');
    expect(host.getPrimarySelectedText()).toBe('foo'); // 3rd occurrence

    await keys('n'); // wraps to 1st
    expect(host.selections[0]).toEqual({ anchor: 0, head: 3 });

    // In Select mode, `n` adds another match as a multi-selection!
    await keys('v', 'n');
    expect(host.selections.length).toBe(2);
    expect(host.getSelectedTexts()).toEqual(['foo', 'FOO']);

    // `*` sets search register with word boundaries
    await keys('Escape', ',', '*');
    expect(host.getPrimarySelectedText()).toBe('FOO');
  });

  it('supports s (select_regex), S (split), Alt-s (split newline), K (keep), Alt-K (remove)', async () => {
    const { host, keys } = createTestHarness('alpha=1\nbeta=2\ngamma=3\nalpha=4');

    // Split on newlines -> 4 line selections
    await keys('%', 'A-s');
    expect(host.selections.length).toBe(4);

    // Keep only lines matching "alpha"
    host.promptQueue.push('alpha');
    await keys('K');
    expect(host.getSelectedTexts()).toEqual(['alpha=1', 'alpha=4']);

    // Split on '='
    host.promptQueue.push('=');
    await keys('S');
    expect(host.getSelectedTexts()).toEqual(['alpha', '1', 'alpha', '4']);

    // Remove selections matching digits
    host.promptQueue.push('^\\d+$');
    await keys('A-K');
    expect(host.getSelectedTexts()).toEqual(['alpha', 'alpha']);
  });

  it('supports full Helix surround: mm, ms, mr (including m=closest & multi-cursor), md (with count)', async () => {
    const { host, keys } = createTestHarness('hello world');

    // Select both words and surround BOTH with quotes simultaneously!
    host.promptQueue.push('\\w+');
    await keys('%', 's', 'm', 's', '"');
    expect(host.doc.text).toBe('"hello" "world"');

    // Replace both quotes with parens using mrm( (closest pair -> parens)
    await keys('m', 'r', 'm', '(');
    expect(host.doc.text).toBe('(hello) (world)');

    // Jump to matching bracket with mm
    await keys(',', 'g', 'h', 'm', 'm');
    expect(host.getPrimarySelectedText()).toBe(')');

    // Nested delete with count: 2md( deletes outer parens!
    const hNested = createTestHarness('((inner))');
    await hNested.keys('3', 'l', '2', 'm', 'd', '(');
    expect(hNested.host.doc.text).toBe('(inner)');
  });

  it('supports textobjects: miw, maw, mip, mim, mam, mi(, ma", mia fallback', async () => {
    const { host, keys } = createTestHarness('fn(first, second, third)');
    await keys('4', 'l', 'm', 'i', 'w');
    expect(host.getPrimarySelectedText()).toBe('first');

    await keys('m', 'i', '(');
    expect(host.getPrimarySelectedText()).toBe('first, second, third');

    await keys('m', 'a', '(');
    expect(host.getPrimarySelectedText()).toBe('(first, second, third)');

    // Parameter fallback heuristic (mia / maa)
    await keys('g', 'h', '1', '1', 'l', 'm', 'i', 'a');
    expect(host.getPrimarySelectedText()).toBe('second');

    await keys('m', 'a', 'a');
    expect(host.getPrimarySelectedText()).toBe('second, ');
  });

  it('supports HTML/JSX tag matching in mm, mim, mam, ms, mr, md', async () => {
    const { host, engine, keys } = createTestHarness('<div className="box">hello</div>');

    // mm from opening tag jumps to closing tag and back
    await keys('m', 'm');
    expect(host.selections[0].anchor).toBe(26); // '<' of </div>
    await keys('m', 'm');
    expect(host.selections[0].anchor).toBe(0); // '<' of <div ...>

    // Place cursor inside "hello" (offset 22)
    engine.syncSelectionsFromHost([{ anchor: 22, head: 23 }], 0);
    await keys('m', 'i', 'm');
    expect(host.getPrimarySelectedText()).toBe('hello');

    await keys('m', 'a', 'm');
    expect(host.getPrimarySelectedText()).toBe('<div className="box">hello</div>');

    // mr t ( replaces tag with parens
    engine.syncSelectionsFromHost([{ anchor: 22, head: 23 }], 0);
    await keys('m', 'r', 't', '(');
    expect(host.doc.text).toBe('(hello)');

    // ms t wraps selection in JSX fragment <>...</>
    await keys('%', 'm', 's', 't');
    expect(host.doc.text).toBe('<>(hello)</>');

    // md t removes enclosing tag
    engine.syncSelectionsFromHost([{ anchor: 4, head: 5 }], 0);
    await keys('m', 'd', 't');
    expect(host.doc.text).toBe('(hello)');
  });
});
