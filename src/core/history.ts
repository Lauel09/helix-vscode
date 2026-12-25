import { HelixRange } from './types';

export interface HistoryRevision {
  id: number;
  parentId: number | null;
  children: number[];
  lastChildId: number | null;
  timestamp: number;
  text: string;
  selections: HelixRange[];
  primaryIndex: number;
}

export interface ParsedTimeSpec {
  value: number;
  isTime: boolean;
}

const TIME_UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
};

/**
 * Parse a Helix `:earlier` / `:later` argument:
 * - bare positive integer (e.g. `3`) => step count
 * - duration with unit (e.g. `10s`, `5m`, `2h`, `1d`, `500ms`) => milliseconds
 */
export function parseTimeSpec(raw?: string): ParsedTimeSpec | null {
  if (!raw || !raw.trim()) return { value: 1, isTime: false };
  const trimmed = raw.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n > 0 ? { value: n, isTime: false } : null;
  }
  const match = /^(\d+)\s*([a-z]+)$/.exec(trimmed);
  if (!match) return null;
  const amount = parseInt(match[1], 10);
  const unitMs = TIME_UNIT_MS[match[2]];
  if (!Number.isFinite(amount) || amount <= 0 || !unitMs) return null;
  return { value: amount * unitMs, isTime: true };
}

function cloneRanges(ranges: HelixRange[]): HelixRange[] {
  return ranges.map((r) => ({ ...r }));
}

export class UndoTree {
  private revisions = new Map<number, HistoryRevision>();
  private chronologicalIds: number[] = [];
  private nextId = 0;
  private currentId: number | null = null;

  constructor(private readonly maxRevisions = 500) {}

  get current(): HistoryRevision | null {
    return this.currentId !== null ? (this.revisions.get(this.currentId) ?? null) : null;
  }

  get size(): number {
    return this.chronologicalIds.length;
  }

  ensureSnapshot(text: string, selections: HelixRange[], primaryIndex: number, now = Date.now()): HistoryRevision {
    const cur = this.current;
    if (!cur) {
      return this.addRevision(null, text, selections, primaryIndex, now);
    }
    if (cur.text === text) {
      return cur;
    }
    return this.addRevision(cur.id, text, selections, primaryIndex, now);
  }

  record(text: string, selections: HelixRange[], primaryIndex: number, now = Date.now()): HistoryRevision {
    const cur = this.current;
    if (cur && cur.text === text) {
      cur.selections = cloneRanges(selections);
      cur.primaryIndex = primaryIndex;
      return cur;
    }
    return this.addRevision(cur ? cur.id : null, text, selections, primaryIndex, now);
  }

  undo(steps = 1): HistoryRevision | null {
    let cur = this.current;
    if (!cur) return null;
    let moved = false;
    for (let i = 0; i < steps; i++) {
      if (cur.parentId === null) break;
      const parent = this.revisions.get(cur.parentId);
      if (!parent) break;
      parent.lastChildId = cur.id;
      cur = parent;
      moved = true;
    }
    if (!moved) return null;
    this.currentId = cur.id;
    return cur;
  }

  redo(steps = 1): HistoryRevision | null {
    let cur = this.current;
    if (!cur) return null;
    let moved = false;
    for (let i = 0; i < steps; i++) {
      const nextId = cur.lastChildId ?? cur.children[cur.children.length - 1] ?? null;
      if (nextId === null) break;
      const child = this.revisions.get(nextId);
      if (!child) break;
      cur = child;
      moved = true;
    }
    if (!moved) return null;
    this.currentId = cur.id;
    return cur;
  }

  earlier(value: number, isTime: boolean): HistoryRevision | null {
    const cur = this.current;
    if (!cur || this.chronologicalIds.length <= 1) return null;
    const curIdx = this.chronologicalIds.indexOf(cur.id);
    if (curIdx <= 0) return null;

    if (!isTime) {
      const targetIdx = Math.max(0, curIdx - Math.max(1, value));
      const target = this.revisions.get(this.chronologicalIds[targetIdx]);
      if (!target || target.id === cur.id) return null;
      this.currentId = target.id;
      return target;
    }

    const cutoff = cur.timestamp - value;
    let targetIdx = 0;
    for (let i = curIdx - 1; i >= 0; i--) {
      const rev = this.revisions.get(this.chronologicalIds[i]);
      if (rev && rev.timestamp <= cutoff) {
        targetIdx = i;
        break;
      }
    }
    const target = this.revisions.get(this.chronologicalIds[targetIdx]);
    if (!target || target.id === cur.id) return null;
    this.currentId = target.id;
    return target;
  }

  later(value: number, isTime: boolean): HistoryRevision | null {
    const cur = this.current;
    if (!cur || this.chronologicalIds.length <= 1) return null;
    const curIdx = this.chronologicalIds.indexOf(cur.id);
    if (curIdx === -1 || curIdx >= this.chronologicalIds.length - 1) return null;

    if (!isTime) {
      const targetIdx = Math.min(this.chronologicalIds.length - 1, curIdx + Math.max(1, value));
      const target = this.revisions.get(this.chronologicalIds[targetIdx]);
      if (!target || target.id === cur.id) return null;
      this.currentId = target.id;
      return target;
    }

    const cutoff = cur.timestamp + value;
    let targetIdx = this.chronologicalIds.length - 1;
    for (let i = curIdx + 1; i < this.chronologicalIds.length; i++) {
      const rev = this.revisions.get(this.chronologicalIds[i]);
      if (rev && rev.timestamp >= cutoff) {
        targetIdx = i;
        break;
      }
    }
    const target = this.revisions.get(this.chronologicalIds[targetIdx]);
    if (!target || target.id === cur.id) return null;
    this.currentId = target.id;
    return target;
  }

  private addRevision(
    parentId: number | null,
    text: string,
    selections: HelixRange[],
    primaryIndex: number,
    timestamp: number,
  ): HistoryRevision {
    const id = this.nextId++;
    const rev: HistoryRevision = {
      id,
      parentId,
      children: [],
      lastChildId: null,
      timestamp,
      text,
      selections: cloneRanges(selections),
      primaryIndex,
    };
    this.revisions.set(id, rev);
    this.chronologicalIds.push(id);
    if (parentId !== null) {
      const parent = this.revisions.get(parentId);
      if (parent) {
        parent.children.push(id);
        parent.lastChildId = id;
      }
    }
    this.currentId = id;

    // Trim oldest revisions if we exceed maxRevisions
    while (this.chronologicalIds.length > this.maxRevisions) {
      const oldestId = this.chronologicalIds.shift()!;
      if (oldestId === this.currentId) {
        this.chronologicalIds.unshift(oldestId);
        break;
      }
      this.revisions.delete(oldestId);
    }

    return rev;
  }
}

export class DocumentHistoryManager {
  private trees = new Map<string, UndoTree>();

  getTree(uri: string): UndoTree {
    let tree = this.trees.get(uri);
    if (!tree) {
      tree = new UndoTree();
      this.trees.set(uri, tree);
    }
    return tree;
  }

  ensureSnapshot(uri: string, text: string, selections: HelixRange[], primaryIndex: number, now = Date.now()): void {
    this.getTree(uri).ensureSnapshot(text, selections, primaryIndex, now);
  }

  record(uri: string, text: string, selections: HelixRange[], primaryIndex: number, now = Date.now()): void {
    this.getTree(uri).record(text, selections, primaryIndex, now);
  }

  earlier(uri: string, value: number, isTime: boolean): HistoryRevision | null {
    return this.getTree(uri).earlier(value, isTime);
  }

  later(uri: string, value: number, isTime: boolean): HistoryRevision | null {
    return this.getTree(uri).later(value, isTime);
  }

  clear(uri?: string): void {
    if (uri) this.trees.delete(uri);
    else this.trees.clear();
  }
}
