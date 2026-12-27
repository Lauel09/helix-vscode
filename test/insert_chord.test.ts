import { describe, expect, it } from 'vitest';
import { HelixEngine } from '../src/core/engine';
import { HelixRange } from '../src/core/types';
import { createTestHarness, MockHost } from './mock_host';

/**
 * Simulate VS Code's `default:type` path: when handleKey returns false, the host inserts the
 * character at the current carets, moves them, and records the inserted text for `.` repeat.
 */
async function press(engine: HelixEngine, host: MockHost, key: string): Promise<boolean> {
  const consumed = await engine.handleKey(key);
  if (!consumed) {
    const edits: { start: number; end: number; newText: string }[] = [];
    const nextRanges: HelixRange[] = [];
    let shift = 0;
    for (const r of engine.selections.ranges) {
      const pos = r.head;
      edits.push({ start: pos, end: pos, newText: key });
      const newPos = pos + shift + key.length;
      shift += key.length;
      nextRanges.push({ anchor: newPos, head: newPos });
    }
    host.applyEdits(edits);
    engine.recordInsertChange(0, key);
    engine.syncSelectionsFromHost(nextRanges, engine.selections.primaryIndex);
  }
  return consumed;
}

function makeClock(start = 1000): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('Insert-mode multi-key chord mappings', () => {
  it('inserts the first key immediately while staying in insert mode', async () => {
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('', { config });
    await keys('i');
    await press(engine, host, 'j');
    expect(host.doc.text).toBe('j');
    expect(engine.mode).toBe('insert');
  });

  it('keeps the prefix when the next key does not match a chord', async () => {
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('', { config });
    await keys('i');
    for (const ch of ['j', 'u', 's', 't']) {
      await press(engine, host, ch);
    }
    expect(host.doc.text).toBe('just');
    expect(engine.mode).toBe('insert');
  });

  it('deletes the prefix and enters normal mode when the chord completes in time', async () => {
    const clock = makeClock();
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('x', { config, now: clock.now });
    await keys('i');
    await press(engine, host, 'j');
    expect(host.doc.text).toBe('jx');
    await press(engine, host, 'k');
    expect(host.doc.text).toBe('x');
    expect(engine.mode).toBe('normal');

    // `.` replay must not contain the removed chord prefix.
    await keys('.');
    expect(host.doc.text).not.toContain('j');
  });

  it('does not trigger the chord after insertChordTimeoutMs elapses', async () => {
    const clock = makeClock();
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('', { config, now: clock.now });
    await keys('i');
    await press(engine, host, 'j');
    clock.advance(300);
    await press(engine, host, 'k');
    expect(engine.mode).toBe('insert');
    expect(host.doc.text).toBe('jk');
  });

  it('allows overlapping prefix chars to start a fresh chord', async () => {
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('', { config });
    await keys('i');
    await press(engine, host, 'j');
    await press(engine, host, 'j');
    await press(engine, host, 'k');
    expect(engine.mode).toBe('normal');
    expect(host.doc.text).toBe('j');
  });

  it('handles same-key chords (j = { j = "normal_mode" })', async () => {
    const config = { keys: { normal: {}, select: {}, insert: { j: { j: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('', { config });
    await keys('i');
    await press(engine, host, 'j');
    await press(engine, host, 'j');
    expect(engine.mode).toBe('normal');
    expect(host.doc.text).toBe('');
  });

  it('handles 3-key sequences and preserves text when interrupted', async () => {
    const config = {
      keys: { normal: {}, select: {}, insert: { j: { k: { l: 'normal_mode' } } } },
    };
    const first = createTestHarness('', { config });
    await first.keys('i');
    for (const ch of ['j', 'k', 'l']) {
      await press(first.engine, first.host, ch);
    }
    expect(first.engine.mode).toBe('normal');
    expect(first.host.doc.text).toBe('');

    const second = createTestHarness('', { config });
    await second.keys('i');
    for (const ch of ['j', 'k', 'x']) {
      await press(second.engine, second.host, ch);
    }
    expect(second.engine.mode).toBe('insert');
    expect(second.host.doc.text).toBe('jkx');
  });

  it('removes the prefix on all cursors in multi-cursor Insert mode', async () => {
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('aa\nbb', { config });
    await keys('%', 'A-s', 'i');
    expect(engine.selections.ranges.length).toBe(2);
    await press(engine, host, 'j');
    expect(host.doc.text).toBe('jaa\njbb');
    await press(engine, host, 'k');
    expect(host.doc.text).toBe('aa\nbb');
    expect(engine.mode).toBe('normal');
    expect(engine.selections.ranges.map((r) => Math.min(r.anchor, r.head))).toEqual([0, 3]);
  });

  it('ignores the chord without deleting the prefix when the cursor moved externally', async () => {
    const clock = makeClock();
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('hello', { config, now: clock.now });
    await keys('i');
    await press(engine, host, 'j');
    expect(host.doc.text).toBe('jhello');
    engine.syncSelectionsFromHost([{ anchor: 5, head: 5 }], 0);
    clock.advance(50);
    await press(engine, host, 'k');
    expect(engine.mode).toBe('insert');
    expect(host.doc.text).toBe('jhellko');
    expect(host.doc.text.startsWith('j')).toBe(true);
  });

  it('keeps the inserted prefix on Escape', async () => {
    const config = { keys: { normal: {}, select: {}, insert: { j: { k: 'normal_mode' } } } };
    const { host, engine, keys } = createTestHarness('', { config });
    await keys('i');
    await press(engine, host, 'j');
    await keys('Escape');
    expect(engine.mode).toBe('normal');
    expect(host.doc.text).toBe('j');
  });
});
