import { TextDocumentModel } from './document';
import { HelixRange } from './types';

/**
 * Faithful implementation of Helix's Selection & Range algebra (`helix-core/src/selection.rs`).
 */

export function rangeFrom(r: HelixRange): number {
  return Math.min(r.anchor, r.head);
}

export function rangeTo(r: HelixRange): number {
  return Math.max(r.anchor, r.head);
}

export function rangeLen(r: HelixRange): number {
  return Math.abs(r.head - r.anchor);
}

export function isForward(r: HelixRange): boolean {
  return r.anchor <= r.head;
}

/**
 * Block cursor character offset of a Helix range.
 * - For forward non-empty range [anchor, head): head - 1 (or prevCharOffset for CRLF).
 * - For backward range [head, anchor): head.
 * - For empty range (EOF / Insert mode): head.
 */
export function rangeCursor(r: HelixRange, doc: TextDocumentModel): number {
  if (r.head > r.anchor) {
    return doc.prevCharOffset(r.head);
  }
  return Math.min(r.head, doc.length);
}

/** Create a 1-character forward block cursor range at `offset`. */
export function pointRange(offset: number, doc: TextDocumentModel, stickyColumn?: number): HelixRange {
  const clamped = Math.max(0, Math.min(offset, doc.length));
  const head = clamped < doc.length ? doc.nextCharOffset(clamped) : clamped;
  return { anchor: clamped, head, stickyColumn };
}

/** Create a zero-width caret range (used in Insert mode). */
export function caretRange(offset: number, doc: TextDocumentModel): HelixRange {
  const clamped = Math.max(0, Math.min(offset, doc.length));
  return { anchor: clamped, head: clamped };
}

/** Ensure a range in Normal/Select mode is at least 1 character wide (unless at EOF). */
export function ensureNonEmpty(r: HelixRange, doc: TextDocumentModel): HelixRange {
  const anchor = Math.max(0, Math.min(r.anchor, doc.length));
  const head = Math.max(0, Math.min(r.head, doc.length));
  if (anchor === head && anchor < doc.length) {
    return { anchor, head: doc.nextCharOffset(anchor), stickyColumn: r.stickyColumn };
  }
  return { anchor, head, stickyColumn: r.stickyColumn };
}

/** Collapse selection to its active cursor (Helix `;`). */
export function collapseRange(r: HelixRange, doc: TextDocumentModel): HelixRange {
  const cursor = rangeCursor(r, doc);
  return pointRange(cursor, doc);
}

/** Flip selection anchor and head (Helix `Alt-;`). */
export function flipRange(r: HelixRange): HelixRange {
  return { anchor: r.head, head: r.anchor };
}

/** Ensure selection faces forward (anchor <= head) (Helix `Alt-:`). */
export function ensureForward(r: HelixRange): HelixRange {
  if (r.anchor <= r.head) return { ...r };
  return { anchor: r.head, head: r.anchor };
}

/**
 * Extend a range to include target cursor `targetOffset` (Helix `Range::put_cursor(..., extend=true)`).
 * Preserves Helix's exact inclusive anchor pivot behavior when crossing anchor!
 */
export function putCursor(
  r: HelixRange,
  targetOffset: number,
  extend: boolean,
  doc: TextDocumentModel,
  stickyColumn?: number,
): HelixRange {
  const pos = Math.max(0, Math.min(targetOffset, doc.length));
  if (!extend) {
    return pointRange(pos, doc, stickyColumn);
  }

  // Extending: determine how anchor pivots so the anchor character stays included
  const curFrom = rangeFrom(r);
  const curTo = rangeTo(r);
  const wasForward = r.anchor <= r.head;

  // The anchor character offset:
  // If forward [anchor, head), anchor char starts at r.anchor, ends at nextChar(r.anchor).
  // If backward [head, anchor), anchor char ends at r.anchor, starts at prevChar(r.anchor).
  const anchorCharStart = wasForward ? r.anchor : doc.prevCharOffset(r.anchor);
  const anchorCharEnd = wasForward ? (r.anchor < doc.length ? doc.nextCharOffset(r.anchor) : r.anchor) : r.anchor;

  if (pos >= anchorCharStart) {
    // Result is forward: anchor at anchorCharStart, head after pos
    const newHead = pos < doc.length ? doc.nextCharOffset(pos) : pos;
    return { anchor: anchorCharStart, head: newHead, stickyColumn };
  } else {
    // Result is backward: anchor at anchorCharEnd, head at pos
    const newAnchor = curFrom === curTo ? anchorCharEnd : anchorCharEnd;
    return { anchor: newAnchor, head: pos, stickyColumn };
  }
}

/**
 * Immutable SelectionSet maintaining sorted, non-overlapping selections and a valid primaryIndex,
 * mirroring `helix-core::Selection`.
 */
export class SelectionSet {
  readonly ranges: HelixRange[];
  readonly primaryIndex: number;

  constructor(ranges: HelixRange[], primaryIndex = 0) {
    if (ranges.length === 0) {
      this.ranges = [{ anchor: 0, head: 0 }];
      this.primaryIndex = 0;
    } else {
      this.ranges = ranges;
      this.primaryIndex = Math.max(0, Math.min(primaryIndex, ranges.length - 1));
    }
  }

  static single(range: HelixRange): SelectionSet {
    return new SelectionSet([range], 0);
  }

  static point(offset: number, doc: TextDocumentModel): SelectionSet {
    return new SelectionSet([pointRange(offset, doc)], 0);
  }

  get primary(): HelixRange {
    return this.ranges[this.primaryIndex];
  }

  get length(): number {
    return this.ranges.length;
  }

  /**
   * Sort ranges by document position and merge any overlapping ranges,
   * tracking the primary selection index accurately.
   */
  normalize(doc: TextDocumentModel, ensureBlock = true): SelectionSet {
    // Fast path for the 99% single-selection case (zero wrapper objects, zero sorting)
    if (this.ranges.length === 1) {
      const r = this.ranges[0];
      const normalized = ensureBlock
        ? ensureNonEmpty(r, doc)
        : {
            anchor: Math.max(0, Math.min(r.anchor, doc.length)),
            head: Math.max(0, Math.min(r.head, doc.length)),
            stickyColumn: r.stickyColumn,
          };
      return new SelectionSet([normalized], 0);
    }

    const tagged = this.ranges.map((r, idx) => ({
      range: ensureBlock ? ensureNonEmpty(r, doc) : {
        anchor: Math.max(0, Math.min(r.anchor, doc.length)),
        head: Math.max(0, Math.min(r.head, doc.length)),
        stickyColumn: r.stickyColumn,
      },
      isPrimary: idx === this.primaryIndex,
    }));

    tagged.sort((a, b) => {
      const df = rangeFrom(a.range) - rangeFrom(b.range);
      if (df !== 0) return df;
      return rangeTo(a.range) - rangeTo(b.range);
    });

    const merged: { range: HelixRange; isPrimary: boolean }[] = [];
    for (const item of tagged) {
      if (merged.length === 0) {
        merged.push(item);
        continue;
      }
      const prev = merged[merged.length - 1];
      const prevFrom = rangeFrom(prev.range);
      const prevTo = rangeTo(prev.range);
      const curFrom = rangeFrom(item.range);
      const curTo = rangeTo(item.range);

      // Overlap check: strictly overlapping, or identical empty range at same offset
      const overlaps = curFrom < prevTo || (prevFrom === prevTo && curFrom === prevFrom);
      if (overlaps) {
        const mergedFrom = Math.min(prevFrom, curFrom);
        const mergedTo = Math.max(prevTo, curTo);
        const forward = isForward(item.isPrimary ? item.range : prev.range);
        prev.range = forward
          ? { anchor: mergedFrom, head: mergedTo, stickyColumn: item.range.stickyColumn }
          : { anchor: mergedTo, head: mergedFrom, stickyColumn: item.range.stickyColumn };
        prev.isPrimary = prev.isPrimary || item.isPrimary;
      } else {
        merged.push(item);
      }
    }

    const newPrimary = Math.max(0, merged.findIndex((m) => m.isPrimary));
    return new SelectionSet(
      merged.map((m) => m.range),
      newPrimary,
    );
  }

  map(fn: (range: HelixRange, index: number) => HelixRange, doc?: TextDocumentModel, ensureBlock = true): SelectionSet {
    const next = new SelectionSet(
      this.ranges.map((r, i) => fn(r, i)),
      this.primaryIndex,
    );
    return doc ? next.normalize(doc, ensureBlock) : next;
  }

  /** Keep only the primary selection (Helix `,`). */
  keepPrimary(): SelectionSet {
    return new SelectionSet([this.primary], 0);
  }

  /** Remove the primary selection if more than one exists (Helix `Alt-,`). */
  removePrimary(): SelectionSet {
    if (this.ranges.length <= 1) return this;
    const next = this.ranges.filter((_, i) => i !== this.primaryIndex);
    const nextPrimary = this.primaryIndex >= next.length ? next.length - 1 : this.primaryIndex;
    return new SelectionSet(next, nextPrimary);
  }

  /** Rotate primary selection backward (Helix `(`) or forward (Helix `)`). */
  rotatePrimary(delta: number): SelectionSet {
    if (this.ranges.length <= 1) return this;
    const len = this.ranges.length;
    const nextPrimary = ((this.primaryIndex + delta) % len + len) % len;
    return new SelectionSet(this.ranges, nextPrimary);
  }

  /** Merge all selections into one spanning selection (Helix `Alt--`). */
  mergeAll(): SelectionSet {
    const minFrom = Math.min(...this.ranges.map(rangeFrom));
    const maxTo = Math.max(...this.ranges.map(rangeTo));
    const forward = isForward(this.primary);
    return new SelectionSet([forward ? { anchor: minFrom, head: maxTo } : { anchor: maxTo, head: minFrom }], 0);
  }

  /** Merge consecutive/touching selections (Helix `Alt-_`). */
  mergeConsecutive(): SelectionSet {
    if (this.ranges.length <= 1) return this;
    const result: { range: HelixRange; isPrimary: boolean }[] = [];
    for (let i = 0; i < this.ranges.length; i++) {
      const r = this.ranges[i];
      const isPrimary = i === this.primaryIndex;
      if (result.length > 0 && rangeFrom(r) <= rangeTo(result[result.length - 1].range)) {
        const prev = result[result.length - 1];
        const from = Math.min(rangeFrom(prev.range), rangeFrom(r));
        const to = Math.max(rangeTo(prev.range), rangeTo(r));
        const fwd = isForward(isPrimary ? r : prev.range);
        prev.range = fwd ? { anchor: from, head: to } : { anchor: to, head: from };
        prev.isPrimary = prev.isPrimary || isPrimary;
      } else {
        result.push({ range: r, isPrimary });
      }
    }
    const primaryIdx = Math.max(0, result.findIndex((x) => x.isPrimary));
    return new SelectionSet(result.map((x) => x.range), primaryIdx);
  }
}
