import { TextDocumentModel } from './document';
import { putCursor, rangeCursor, rangeFrom, rangeTo, SelectionSet } from './selection';
import { HelixRange, TextEdit } from './types';

/**
 * Full Helix Match & Surround Engine (`mm`, `ms<c>`, `mr<from><to>`, `md<c>`).
 * Supports multi-selection, count (nth outer pair), asymmetric pairs, quotes,
 * and `m` = closest surrounding pair (just like native Helix!).
 */

export const SURROUND_PAIRS: readonly [string, string][] = [
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['<', '>'],
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
];

export const BRACKET_PAIRS: readonly [string, string][] = [
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['<', '>'],
];

export function resolveSurroundPair(ch: string): [string, string] {
  switch (ch) {
    case '(':
    case ')':
    case 'b':
      return ['(', ')'];
    case '[':
    case ']':
      return ['[', ']'];
    case '{':
    case '}':
    case 'B':
      return ['{', '}'];
    case '<':
    case '>':
      return ['<', '>'];
    case 't':
      return ['<>', '</>'];
    default:
      return [ch, ch];
  }
}

export interface SurroundMatch {
  openOffset: number;
  closeOffset: number;
  openLength: number;
  closeLength: number;
  openChar: string;
  closeChar: string;
}

interface HtmlTagToken {
  kind: 'open' | 'close';
  name: string;
  start: number;
  end: number;
}

const HTML_TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9._:-]*)?(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?\s*(\/?)>/g;

function scanHtmlTagPairs(text: string): SurroundMatch[] {
  const stack: HtmlTagToken[] = [];
  const pairs: SurroundMatch[] = [];
  HTML_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HTML_TAG_RE.exec(text)) !== null) {
    const isClose = m[1] === '/';
    const name = m[2] ?? '';
    const isSelfClosing = m[3] === '/';
    const start = m.index;
    const end = m.index + m[0].length;
    if (isSelfClosing) continue;
    // Skip comparison operators like `a < b > c` that aren't valid tags/fragments
    if (!name && m[0] !== '<>' && m[0] !== '</>') continue;

    if (!isClose) {
      stack.push({ kind: 'open', name, start, end });
    } else {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          const open = stack[i];
          stack.splice(i, 1);
          pairs.push({
            openOffset: open.start,
            closeOffset: start,
            openLength: open.end - open.start,
            closeLength: end - start,
            openChar: text.slice(open.start, open.end),
            closeChar: text.slice(start, end),
          });
          break;
        }
      }
    }
  }
  return pairs;
}

export function findEnclosingHtmlTag(
  doc: TextDocumentModel,
  from: number,
  to: number,
  count = 1,
): SurroundMatch | null {
  const pairs = scanHtmlTagPairs(doc.text);
  const enclosing = pairs.filter(
    (p) => p.openOffset <= from && p.closeOffset + p.closeLength >= Math.max(from, to),
  );
  if (enclosing.length < count) return null;
  enclosing.sort(
    (a, b) =>
      a.closeOffset + a.closeLength - a.openOffset - (b.closeOffset + b.closeLength - b.openOffset),
  );
  return enclosing[count - 1] ?? null;
}

/**
 * Find the nth enclosing pair around `range` (1-based `count`).
 * If `pairChar === 'm'`, finds the closest enclosing pair (including HTML/JSX tags!).
 * If `pairChar === 't'`, finds the nth enclosing HTML/JSX tag.
 */
export function findEnclosingPair(
  doc: TextDocumentModel,
  from: number,
  to: number,
  pairChar: string,
  count = 1,
): SurroundMatch | null {
  if (pairChar === 't') {
    return findEnclosingHtmlTag(doc, from, to, count);
  }
  if (pairChar === 'm') {
    return findClosestEnclosingPair(doc, from, to, count);
  }
  const [open, close] = resolveSurroundPair(pairChar);
  return findSpecificEnclosingPair(doc, from, to, open, close, count);
}

function findSpecificEnclosingPair(
  doc: TextDocumentModel,
  from: number,
  to: number,
  open: string,
  close: string,
  count: number,
): SurroundMatch | null {
  const text = doc.text;

  if (open === close) {
    // Symmetric delimiter (quotes, etc.): scan on same line first, then full doc
    const startLine = doc.positionAt(from).line;
    const endLine = doc.positionAt(Math.max(from, to - 1)).line;
    const lineStart = doc.lineStart(startLine);
    const lineEnd = doc.lineEnd(endLine);

    const searchBounds: [number, number][] = [
      [lineStart, lineEnd],
      [0, text.length],
    ];

    for (const [bStart, bEnd] of searchBounds) {
      const positions: number[] = [];
      for (let i = bStart; i < bEnd; i++) {
        if (text[i] === open && (i === 0 || text[i - 1] !== '\\')) {
          positions.push(i);
        }
      }
      // Pair them up sequentially: (0,1), (2,3), ...
      const enclosing: SurroundMatch[] = [];
      for (let i = 0; i + 1 < positions.length; i += 2) {
        const o = positions[i];
        const c = positions[i + 1];
        if (o <= from && c >= Math.max(from, to - 1)) {
          enclosing.push({
            openOffset: o,
            closeOffset: c,
            openLength: open.length,
            closeLength: close.length,
            openChar: open,
            closeChar: close,
          });
        }
      }
      if (enclosing.length >= count) {
        // Innermost first
        enclosing.sort((a, b) => (a.closeOffset - a.openOffset) - (b.closeOffset - b.openOffset));
        return enclosing[count - 1];
      }
    }
    return null;
  }

  // Asymmetric balanced bracket pair
  // Check if cursor is directly on the open or close bracket
  let searchFrom = from;
  let searchTo = Math.max(from, to - 1);

  if (from < text.length && text[from] === open && to <= from + 1) {
    // Cursor is sitting directly on opening bracket — find its match
    const matchClose = findMatchingForward(text, from, open, close);
    if (matchClose !== -1 && count === 1) {
      return {
        openOffset: from,
        closeOffset: matchClose,
        openLength: open.length,
        closeLength: close.length,
        openChar: open,
        closeChar: close,
      };
    }
    searchFrom = from - 1;
  } else if (from < text.length && text[from] === close && to <= from + 1) {
    const matchOpen = findMatchingBackward(text, from, open, close);
    if (matchOpen !== -1 && count === 1) {
      return {
        openOffset: matchOpen,
        closeOffset: from,
        openLength: open.length,
        closeLength: close.length,
        openChar: open,
        closeChar: close,
      };
    }
    searchTo = from + 1;
  }

  let depth = 0;
  let remaining = count;
  let openOffset = -1;
  for (let i = searchFrom; i >= 0; i--) {
    const ch = text[i];
    if (i < searchFrom && ch === close) {
      depth++;
    } else if (ch === open) {
      if (depth === 0) {
        const closePos = findMatchingForward(text, i, open, close);
        if (closePos !== -1 && closePos >= searchTo) {
          remaining--;
          if (remaining === 0) {
            openOffset = i;
            return {
              openOffset,
              closeOffset: closePos,
              openLength: open.length,
              closeLength: close.length,
              openChar: open,
              closeChar: close,
            };
          }
        }
      } else {
        depth--;
      }
    }
  }
  return null;
}

function findClosestEnclosingPair(
  doc: TextDocumentModel,
  from: number,
  to: number,
  count: number,
): SurroundMatch | null {
  const candidates: SurroundMatch[] = [];
  for (const [open, close] of SURROUND_PAIRS) {
    // Collect up to `count` nesting levels per pair type
    for (let lvl = 1; lvl <= count; lvl++) {
      const m = findSpecificEnclosingPair(doc, from, to, open, close, lvl);
      if (m) candidates.push(m);
      else break;
    }
  }
  // Include HTML/JSX tag pairs as candidates for `mim`/`mam`/`mdm`/`mrm`
  for (let lvl = 1; lvl <= count; lvl++) {
    const tag = findEnclosingHtmlTag(doc, from, to, lvl);
    if (tag) candidates.push(tag);
    else break;
  }
  if (candidates.length === 0) return null;
  // Sort innermost to outermost (smallest span first)
  candidates.sort(
    (a, b) =>
      a.closeOffset + a.closeLength - a.openOffset - (b.closeOffset + b.closeLength - b.openOffset),
  );
  return candidates[Math.min(count - 1, candidates.length - 1)] ?? null;
}

function findMatchingForward(text: string, openPos: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openPos; i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingBackward(text: string, closePos: number, open: string, close: string): number {
  let depth = 0;
  for (let i = closePos; i >= 0; i--) {
    if (text[i] === close) depth++;
    else if (text[i] === open) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Helix `mm` (`match_brackets`): Jump (or extend in Select mode) to matching bracket.
 * If not on a bracket, jumps to the nearest enclosing bracket's match on the line/scope.
 */
export function matchBrackets(
  selections: SelectionSet,
  doc: TextDocumentModel,
  extend: boolean,
): SelectionSet {
  const text = doc.text;
  const htmlPairs = scanHtmlTagPairs(text);
  return selections.map((r) => {
    const cursor = rangeCursor(r, doc);
    const ch = doc.charAt(cursor);

    // Check HTML/JSX opening or closing tag under cursor first
    for (const tag of htmlPairs) {
      if (cursor >= tag.openOffset && cursor < tag.openOffset + tag.openLength) {
        return putCursor(r, tag.closeOffset, extend, doc);
      }
      if (cursor >= tag.closeOffset && cursor < tag.closeOffset + tag.closeLength) {
        return putCursor(r, tag.openOffset, extend, doc);
      }
    }

    for (const [open, close] of BRACKET_PAIRS) {
      if (ch === open) {
        const target = findMatchingForward(text, cursor, open, close);
        if (target !== -1) return putCursor(r, target, extend, doc);
      } else if (ch === close) {
        const target = findMatchingBackward(text, cursor, open, close);
        if (target !== -1) return putCursor(r, target, extend, doc);
      }
    }

    // Not directly on a bracket: search forward on the current line for a bracket, else enclosing pair
    const lineEnd = doc.lineEnd(doc.positionAt(cursor).line);
    for (let i = cursor + 1; i < lineEnd; i++) {
      for (const [open, close] of BRACKET_PAIRS) {
        if (text[i] === open) {
          const target = findMatchingForward(text, i, open, close);
          if (target !== -1) return putCursor(r, target, extend, doc);
        } else if (text[i] === close) {
          const target = findMatchingBackward(text, i, open, close);
          if (target !== -1) return putCursor(r, target, extend, doc);
        }
      }
    }

    const enclosing = findClosestEnclosingPair(doc, cursor, cursor + 1, 1);
    if (enclosing) {
      return putCursor(r, enclosing.openOffset, extend, doc);
    }
    return r;
  }, doc);
}

/**
 * Helix `ms<char>` (`surround_add`): Wrap every selection with the surround pair.
 */
export function surroundAdd(
  selections: SelectionSet,
  doc: TextDocumentModel,
  char: string,
): { edits: TextEdit[]; nextSelections: SelectionSet } {
  const [open, close] = resolveSurroundPair(char);
  const edits: TextEdit[] = [];
  const nextRanges: HelixRange[] = [];

  let cumulativeDelta = 0;
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    edits.push({ start: from, end: from, newText: open });
    edits.push({ start: to, end: to, newText: close });

    // Updated selection wraps the newly added delimiters (Helix behavior)
    const newFrom = from + cumulativeDelta;
    const newTo = to + cumulativeDelta + open.length + close.length;
    nextRanges.push(r.anchor <= r.head ? { anchor: newFrom, head: newTo } : { anchor: newTo, head: newFrom });
    cumulativeDelta += open.length + close.length;
  }

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex),
  };
}

/**
 * Helix `md<char>` (`surround_delete`): Delete enclosing pair around each selection.
 */
export function surroundDelete(
  selections: SelectionSet,
  doc: TextDocumentModel,
  char: string,
  count = 1,
): { edits: TextEdit[]; nextSelections: SelectionSet } {
  const editMap = new Map<number, TextEdit>();
  const matches: (SurroundMatch | null)[] = selections.ranges.map((r) =>
    findEnclosingPair(doc, rangeFrom(r), rangeTo(r), char, count),
  );

  for (const m of matches) {
    if (!m) continue;
    editMap.set(m.openOffset, { start: m.openOffset, end: m.openOffset + m.openLength, newText: '' });
    editMap.set(m.closeOffset, { start: m.closeOffset, end: m.closeOffset + m.closeLength, newText: '' });
  }

  const edits = [...editMap.values()].sort((a, b) => a.start - b.start);
  if (edits.length === 0) return { edits: [], nextSelections: selections };

  const adjustOffset = (offset: number): number => {
    let shift = 0;
    for (const e of edits) {
      if (e.end <= offset) shift -= e.end - e.start;
      else if (e.start < offset) shift -= offset - e.start;
    }
    return Math.max(0, offset + shift);
  };

  const nextRanges = selections.ranges.map((r) => ({
    anchor: adjustOffset(r.anchor),
    head: adjustOffset(r.head),
  }));

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex),
  };
}

/**
 * Helix `mr<from><to>` (`surround_replace`): Replace enclosing pair around each selection.
 */
export function surroundReplace(
  selections: SelectionSet,
  doc: TextDocumentModel,
  fromChar: string,
  toChar: string,
  count = 1,
): { edits: TextEdit[]; nextSelections: SelectionSet } {
  const [newOpen, newClose] = resolveSurroundPair(toChar);
  const editMap = new Map<number, TextEdit>();

  for (const r of selections.ranges) {
    const m = findEnclosingPair(doc, rangeFrom(r), rangeTo(r), fromChar, count);
    if (!m) continue;
    editMap.set(m.openOffset, { start: m.openOffset, end: m.openOffset + m.openLength, newText: newOpen });
    editMap.set(m.closeOffset, { start: m.closeOffset, end: m.closeOffset + m.closeLength, newText: newClose });
  }

  const edits = [...editMap.values()].sort((a, b) => a.start - b.start);
  return { edits, nextSelections: selections };
}
