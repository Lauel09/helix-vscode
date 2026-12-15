import { describe, expect, it } from 'vitest';
import {
  createInitialPreviewState,
  findPreviewMatches,
  handlePreviewKey,
  moveWordBackward,
  moveWordEnd,
  moveWordForward,
  pickNextMatchIndex,
  wordRangeAt,
} from '../src/markdown/preview-core';

describe('Markdown Preview Helix core (read-only motions & search)', () => {
  const sample = 'Hello world! foo.bar_baz\nSecond line with Helix.';

  it('moves by word and WORD forward, backward, and to word end', () => {
    expect(moveWordForward(sample, 0, false)).toBe(6); // "world"
    expect(moveWordForward(sample, 6, false)).toBe(11); // "!"
    expect(moveWordForward(sample, 6, true)).toBe(13); // "foo.bar_baz"
    expect(moveWordEnd(sample, 0, false)).toBe(4); // end of "Hello"
    expect(moveWordBackward(sample, 13, false)).toBe(11); // "!"
    expect(moveWordBackward(sample, 13, true)).toBe(6); // "world!"
    expect(wordRangeAt(sample, 7)).toEqual({ start: 6, end: 11 });
  });

  it('dispatches motions, counts, prefixes, select mode, and passthrough keys', () => {
    const state = createInitialPreviewState();

    // H, L, Space, Ctrl-w pass through to VS Code workbench
    expect(handlePreviewKey(state, sample, 'H')).toEqual({ type: 'passthrough' });
    expect(handlePreviewKey(state, sample, 'L')).toEqual({ type: 'passthrough' });
    expect(handlePreviewKey(state, sample, ' ')).toEqual({ type: 'passthrough' });
    expect(handlePreviewKey(state, sample, 'w', { ctrl: true })).toEqual({ type: 'passthrough' });

    // Counts + vertical motion
    expect(handlePreviewKey(state, sample, '5')).toEqual({ type: 'noop' });
    expect(handlePreviewKey(state, sample, 'j')).toEqual({
      type: 'vertical',
      delta: 5,
      extend: false,
    });

    // Goto prefix: gg / ge / gh / gl
    expect(handlePreviewKey(state, sample, 'g')).toEqual({ type: 'noop' });
    expect(handlePreviewKey(state, sample, 'e')).toEqual({
      type: 'doc_edge',
      edge: 'end',
      extend: false,
    });

    // View prefix: zz / zt / zb
    expect(handlePreviewKey(state, sample, 'z')).toEqual({ type: 'noop' });
    expect(handlePreviewKey(state, sample, 'z')).toEqual({ type: 'view_align', align: 'center' });

    // Shift-I / Shift-A jump to line start / end
    expect(handlePreviewKey(state, sample, 'I')).toEqual({
      type: 'line_edge',
      edge: 'first_non_ws',
      extend: false,
    });
    expect(handlePreviewKey(state, sample, 'A')).toEqual({
      type: 'line_edge',
      edge: 'end',
      extend: false,
    });

    // Select mode extends word motion
    handlePreviewKey(state, sample, 'v');
    expect(state.mode).toBe('select');
    const act = handlePreviewKey(state, sample, 'w');
    expect(act).toEqual({ type: 'set_selection', anchor: 0, head: 6, scroll: true });
    expect(state.anchor).toBe(0);
    expect(state.head).toBe(6);

    // Search triggers
    expect(handlePreviewKey(state, sample, '/')).toEqual({ type: 'open_search', direction: 1 });
    expect(handlePreviewKey(state, sample, '?')).toEqual({ type: 'open_search', direction: -1 });
    expect(handlePreviewKey(state, sample, '*')).toEqual({ type: 'search_word' });

    // Escape clears back to normal mode
    expect(handlePreviewKey(state, sample, 'Escape')).toEqual({ type: 'clear_search_or_mode' });
    expect(state.mode).toBe('normal');
  });

  it('finds smart-case regex matches with literal fallback and wraps next/prev', () => {
    const matches = findPreviewMatches(sample, 'helix', true);
    expect(matches).toHaveLength(1);
    expect(sample.slice(matches[0].start, matches[0].end)).toBe('Helix');

    // Uppercase enforces case sensitivity under smart-case
    expect(findPreviewMatches(sample, 'HELIX', true)).toHaveLength(0);

    // Invalid regex falls back to literal match cleanly
    const lit = findPreviewMatches('a [unclosed bracket', '[unclosed', true);
    expect(lit).toHaveLength(1);

    // Match stepping wraps cleanly
    const multi = findPreviewMatches('cat dog cat bird cat', 'cat', true);
    expect(multi).toHaveLength(3);
    expect(pickNextMatchIndex(multi, 0, 1, -1)).toBe(0);
    expect(pickNextMatchIndex(multi, 0, 1, 2)).toBe(0);
    expect(pickNextMatchIndex(multi, 0, -1, 0)).toBe(2);
  });
});
