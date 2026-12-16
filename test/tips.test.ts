import { describe, expect, it } from 'vitest';
import {
  buildTipCardLayout,
  computeTipDisplayMs,
  HELIX_TIPS,
  HelixTipRotator,
  wrapTipLines,
} from '../src/core/tips';

describe('Helix learning tips catalog & rotator', () => {
  it('wraps every single catalog tip cleanly without truncating any words', () => {
    for (const tip of HELIX_TIPS) {
      const wrapped = wrapTipLines(tip.text, 44, 6);
      expect(wrapped.length).toBeGreaterThanOrEqual(1);
      expect(wrapped.length).toBeLessThanOrEqual(6);
      for (const line of wrapped) {
        expect(line.length).toBeLessThanOrEqual(44);
      }
      expect(wrapped.join(' ')).toBe(tip.text.trim().replace(/\s+/g, ' '));
    }
  });
  it('ships well over 150 unique, non-empty curated tips across categories', () => {
    expect(HELIX_TIPS.length).toBeGreaterThanOrEqual(150);

    const ids = new Set<string>();
    const texts = new Set<string>();
    const categories = new Set<string>();

    for (const tip of HELIX_TIPS) {
      expect(tip.id.trim().length).toBeGreaterThan(0);
      expect(tip.keys.trim().length).toBeGreaterThan(0);
      expect(tip.text.trim().length).toBeGreaterThan(15);
      expect(ids.has(tip.id)).toBe(false);
      expect(texts.has(tip.text)).toBe(false);
      ids.add(tip.id);
      texts.add(tip.text);
      categories.add(tip.category);
    }

    expect(categories.size).toBeGreaterThanOrEqual(10);
  });

  it('computes comfortable human reading durations scaled by word count and WPM', () => {
    const shortTip = { id: 's', category: 'Selection & Motions' as const, keys: 'x', text: 'Select line.' };
    const longTip = {
      id: 'l',
      category: 'Multi-Cursor & Regex' as const,
      keys: 'x… Alt-s I',
      text: 'Select a whole block of lines using x, split into one cursor per line with Alt-s, then press I to prepend text to every line at once.',
    };

    const shortMs = computeTipDisplayMs(shortTip, 160);
    const longMs = computeTipDisplayMs(longTip, 160);
    const fastReaderMs = computeTipDisplayMs(longTip, 260);

    expect(shortMs).toBeGreaterThanOrEqual(6_000);
    expect(longMs).toBeGreaterThan(shortMs);
    expect(longMs).toBeLessThanOrEqual(14_000);
    expect(fastReaderMs).toBeLessThanOrEqual(longMs);
  });

  it('rotates through every tip once before repeating and avoids back-to-back boundary repeats', () => {
    const sample = HELIX_TIPS.slice(0, 5);
    const rotator = new HelixTipRotator(sample, () => 0.42);

    const firstCycle = Array.from({ length: sample.length }, () => rotator.next()!.id);
    expect(new Set(firstCycle).size).toBe(sample.length);

    const nextCycleFirst = rotator.next()!.id;
    expect(nextCycleFirst).not.toBe(firstCycle[firstCycle.length - 1]);
  });

  it('scales learning card dimensions proportionally to viewport size and keeps header/body flush', () => {
    const withMinimap = buildTipCardLayout(true);
    const withoutMinimap = buildTipCardLayout(false);

    // Viewport-proportional sizing via clamp + vw/vh (no fixed 500px/48px desktop lock)
    expect(withMinimap.width).toMatch(/^clamp\(.*vw.*vh.*\)$/);
    expect(withMinimap.headerHeight).toMatch(/^clamp\(.*vw.*vh.*\)$/);
    expect(withMinimap.headerCss).toContain(`width: ${withMinimap.width};`);
    expect(withMinimap.bodyCss).toContain(`width: ${withMinimap.width};`);
    expect(withMinimap.headerCss).toContain(`height: ${withMinimap.headerHeight};`);
    expect(withMinimap.bodyCss).toContain(`top: ${withMinimap.headerHeight};`);
    expect(withMinimap.headerCss).toContain('font-size: clamp(');
    expect(withMinimap.bodyCss).toContain('font-size: clamp(');

    // Minimap reserve is wider than without minimap and never hard-floors at 440px
    expect(withMinimap.left).not.toContain('max(440px');
    expect(withMinimap.left).not.toBe(withoutMinimap.left);
    expect(withMinimap.left).toContain(withMinimap.width);
    expect(withoutMinimap.left).toContain(withoutMinimap.width);
  });
});
