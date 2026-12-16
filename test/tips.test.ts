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

  it('scales learning card dimensions proportionally to viewport size and adapts cleanly to sidebar and splits', () => {
    const sidebarClosed = buildTipCardLayout(true, 1, false);
    const sidebarOpen = buildTipCardLayout(true, 1, true);
    const withoutMinimap = buildTipCardLayout(false, 1, false);
    const splitView = buildTipCardLayout(true, 2, true);

    // Viewport-proportional sizing via clamp + vw (no fixed 500px/48px desktop lock)
    expect(sidebarClosed.width).toMatch(/^clamp\(.*vw.*\)$/);
    expect(sidebarClosed.headerHeight).toMatch(/^clamp\(.*vw.*\)$/);
    expect(sidebarOpen.width).toBe(sidebarClosed.width);
    expect(sidebarOpen.headerHeight).toBe(sidebarClosed.headerHeight);
    expect(sidebarClosed.headerCss).toContain(`width: ${sidebarClosed.width};`);
    expect(sidebarClosed.bodyCss).toContain(`width: ${sidebarClosed.width};`);
    expect(sidebarClosed.headerCss).toContain(`height: ${sidebarClosed.headerHeight};`);
    expect(sidebarClosed.bodyCss).toContain(`top: ${sidebarClosed.headerHeight};`);
    expect(sidebarClosed.headerCss).toContain('font-size: clamp(');
    expect(sidebarClosed.bodyCss).toContain('font-size: clamp(');

    // Sidebar closed hugs right beside minimap; sidebar open shifts left by sidebar reserve
    expect(sidebarClosed.left).not.toContain('max(440px');
    expect(sidebarClosed.left).not.toContain('clamp(300px, 18vw, 380px)');
    expect(sidebarOpen.left).toContain('clamp(300px, 18vw, 380px)');
    expect(sidebarClosed.left).not.toBe(withoutMinimap.left);
    expect(sidebarClosed.left).toContain(sidebarClosed.width);
    expect(sidebarOpen.left).toContain(sidebarOpen.width);
    expect(splitView.left).toContain('/ 2');
  });
});
