import { JumpEntry, HelixRange } from './types';

/**
 * Helix Jumplist (`Ctrl-s` save, `Ctrl-o` backward, `Ctrl-i` forward, `Space-j` picker).
 * Supports multi-selection checkpoints and cross-file navigation.
 */
export class Jumplist {
  private entries: JumpEntry[] = [];
  private current = 0; // index pointing one past the latest entry when at tip, or to current entry
  private readonly maxEntries: number;

  constructor(maxEntries = 100) {
    this.maxEntries = maxEntries;
  }

  /** Save a checkpoint onto the jumplist (truncating forward entries if in the middle). */
  push(entry: JumpEntry): void {
    const cloned: JumpEntry = {
      uri: entry.uri,
      ranges: entry.ranges.map((r) => ({ anchor: r.anchor, head: r.head })),
      primaryIndex: entry.primaryIndex,
      linePreview: entry.linePreview,
    };

    // Truncate any forward entries beyond current
    if (this.current < this.entries.length) {
      this.entries = this.entries.slice(0, this.current);
    }

    // Deduplicate identical consecutive entry
    const prev = this.entries[this.entries.length - 1];
    if (
      prev &&
      prev.uri === cloned.uri &&
      prev.primaryIndex === cloned.primaryIndex &&
      prev.ranges.length === cloned.ranges.length &&
      prev.ranges.every((r, i) => r.anchor === cloned.ranges[i].anchor && r.head === cloned.ranges[i].head)
    ) {
      this.current = this.entries.length;
      return;
    }

    this.entries.push(cloned);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    this.current = this.entries.length;
  }

  /** Jump backward (`Ctrl-o`), saving `currentPos` if currently at tip of jumplist. */
  backward(count: number, currentPos?: JumpEntry): JumpEntry | null {
    if (this.entries.length === 0) return null;

    if (this.current === this.entries.length && currentPos) {
      // Save current location at tip so Ctrl-i can return here
      const last = this.entries[this.entries.length - 1];
      const sameAsLast =
        last &&
        last.uri === currentPos.uri &&
        last.ranges.length === currentPos.ranges.length &&
        last.ranges.every((r, i) => r.anchor === currentPos.ranges[i].anchor && r.head === currentPos.ranges[i].head);
      if (!sameAsLast) {
        this.entries.push({
          uri: currentPos.uri,
          ranges: currentPos.ranges.map((r) => ({ anchor: r.anchor, head: r.head })),
          primaryIndex: currentPos.primaryIndex,
          linePreview: currentPos.linePreview,
        });
        this.current = this.entries.length - 1;
      }
    }

    const target = Math.max(0, this.current - count);
    if (target === this.current && this.current < this.entries.length) {
      return this.entries[this.current];
    }
    this.current = target;
    return this.entries[this.current] ?? null;
  }

  /** Jump forward (`Ctrl-i`). */
  forward(count: number): JumpEntry | null {
    if (this.entries.length === 0) return null;
    if (this.current >= this.entries.length - 1) return null;
    this.current = Math.min(this.entries.length - 1, this.current + count);
    return this.entries[this.current] ?? null;
  }

  list(): readonly JumpEntry[] {
    return this.entries;
  }

  getCurrentIndex(): number {
    return this.current;
  }

  jumpToIndex(index: number): JumpEntry | null {
    if (index < 0 || index >= this.entries.length) return null;
    this.current = index;
    return this.entries[index];
  }
}

export function makeJumpEntry(
  uri: string,
  ranges: HelixRange[],
  primaryIndex: number,
  linePreview?: string,
): JumpEntry {
  return {
    uri,
    ranges: ranges.map((r) => ({ anchor: r.anchor, head: r.head })),
    primaryIndex,
    linePreview,
  };
}
