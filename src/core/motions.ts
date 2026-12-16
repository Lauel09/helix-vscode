import { TextDocumentModel } from './document';
import {
  isForward,
  pointRange,
  putCursor,
  rangeCursor,
  rangeFrom,
  rangeTo,
  SelectionSet,
} from './selection';
import { HelixRange, ViewportInfo } from './types';

export type CharCategory = 'newline' | 'whitespace' | 'word' | 'punctuation';

const UNICODE_WORD_RE = /[\p{L}\p{N}_]/u;
const UNICODE_SPACE_RE = /\s/;

export function categorizeChar(ch: string, longWord = false): CharCategory {
  if (ch.length === 0) return 'punctuation';
  const code = ch.charCodeAt(0);
  if (code < 128) {
    if (code === 10 || code === 13) return 'newline';
    if (code === 32 || code === 9 || code === 11 || code === 12) return 'whitespace';
    if (longWord) return 'word';
    if (
      (code >= 97 && code <= 122) || // a-z
      (code >= 65 && code <= 90) ||  // A-Z
      (code >= 48 && code <= 57) ||  // 0-9
      code === 95                    // _
    ) {
      return 'word';
    }
    return 'punctuation';
  }
  if (UNICODE_SPACE_RE.test(ch)) return 'whitespace';
  if (longWord) return 'word';
  if (UNICODE_WORD_RE.test(ch)) return 'word';
  return 'punctuation';
}

export function moveCharHorizontal(
  selections: SelectionSet,
  doc: TextDocumentModel,
  delta: -1 | 1,
  count: number,
  extend: boolean,
): SelectionSet {
  return selections.map((r) => {
    let cursor = rangeCursor(r, doc);
    for (let i = 0; i < count; i++) {
      if (delta > 0) {
        const next = doc.nextCharOffset(cursor);
        if (next >= doc.length) {
          // Stay on last char if present, or EOF if empty
          break;
        }
        cursor = next;
      } else {
        if (cursor <= 0) break;
        cursor = doc.prevCharOffset(cursor);
      }
    }
    return putCursor(r, cursor, extend, doc, undefined);
  }, doc);
}

export function moveVertical(
  selections: SelectionSet,
  doc: TextDocumentModel,
  delta: -1 | 1,
  count: number,
  extend: boolean,
): SelectionSet {
  return selections.map((r) => {
    const cursor = rangeCursor(r, doc);
    const pos = doc.positionAt(cursor);
    const preferredCol = r.stickyColumn ?? pos.character;
    const targetLine = Math.max(0, Math.min(doc.lineCount - 1, pos.line + delta * count));
    const lineStart = doc.lineStart(targetLine);
    const lineEnd = doc.lineEnd(targetLine);
    const lineLen = lineEnd - lineStart;
    // Allow landing on the newline character when line is empty or preferredCol >= lineLen (Helix behavior)
    const clampedCol = lineLen === 0 ? 0 : Math.min(preferredCol, lineLen);
    const targetOffset = Math.min(lineStart + clampedCol, doc.length);
    return putCursor(r, targetOffset, extend, doc, preferredCol);
  }, doc);
}

/**
 * Exact port of native Helix `helix-core/src/movement.rs` (`word_move`, `range_to_target`, `reached_target`).
 * Handles `w`, `e`, `b`, `W`, `E`, `B`, `Alt-w`, `Alt-e`, `Alt-b` faithfully across punctuation,
 * single-character tokens (like `.` in `install.den`), newlines, and repeated key presses!
 */
export type WordMotionTarget =
  | 'next_word_start'
  | 'next_word_end'
  | 'prev_word_start'
  | 'next_long_word_start'
  | 'next_long_word_end'
  | 'prev_long_word_start'
  | 'next_sub_word_start'
  | 'next_sub_word_end'
  | 'prev_sub_word_start';

function isLineEnding(ch: string): boolean {
  return ch === '\n' || ch === '\r';
}

function isWhitespace(ch: string): boolean {
  if (ch.length === 0) return false;
  const code = ch.charCodeAt(0);
  if (code < 128) {
    return code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12;
  }
  return UNICODE_SPACE_RE.test(ch);
}

function isWordBoundary(a: string, b: string): boolean {
  return categorizeChar(a, false) !== categorizeChar(b, false);
}

function isLongWordBoundary(a: string, b: string): boolean {
  const ca = categorizeChar(a, false);
  const cb = categorizeChar(b, false);
  if ((ca === 'word' && cb === 'punctuation') || (ca === 'punctuation' && cb === 'word')) {
    return false;
  }
  return ca !== cb;
}

function isSubWordBoundary(a: string, b: string, dir: 'forward' | 'backward'): boolean {
  const ca = categorizeChar(a, false);
  const cb = categorizeChar(b, false);
  if (ca === 'word' && cb === 'word') {
    if ((a === '_') !== (b === '_')) return true;
    const isLower = (c: string) => c >= 'a' && c <= 'z';
    const isUpper = (c: string) => c >= 'A' && c <= 'Z';
    if (dir === 'forward') return isLower(a) && isUpper(b);
    return isUpper(a) && isLower(b);
  }
  return ca !== cb;
}

function reachedWordTarget(target: WordMotionTarget, prevCh: string, nextCh: string): boolean {
  switch (target) {
    case 'next_word_start':
      return isWordBoundary(prevCh, nextCh) && (isLineEnding(nextCh) || !isWhitespace(nextCh));
    case 'next_word_end':
    case 'prev_word_start':
      return isWordBoundary(prevCh, nextCh) && (!isWhitespace(prevCh) || isLineEnding(nextCh));
    case 'next_long_word_start':
      return isLongWordBoundary(prevCh, nextCh) && (isLineEnding(nextCh) || !isWhitespace(nextCh));
    case 'next_long_word_end':
    case 'prev_long_word_start':
      return isLongWordBoundary(prevCh, nextCh) && (!isWhitespace(prevCh) || isLineEnding(nextCh));
    case 'next_sub_word_start':
      return (
        isSubWordBoundary(prevCh, nextCh, 'forward') &&
        (isLineEnding(nextCh) || !(isWhitespace(nextCh) || nextCh === '_'))
      );
    case 'next_sub_word_end':
      return (
        isSubWordBoundary(prevCh, nextCh, 'forward') &&
        (!(isWhitespace(prevCh) || prevCh === '_') || isLineEnding(nextCh))
      );
    case 'prev_sub_word_start':
      return (
        isSubWordBoundary(prevCh, nextCh, 'backward') &&
        (!(isWhitespace(prevCh) || prevCh === '_') || isLineEnding(nextCh))
      );
  }
}

function rangeToWordTarget(doc: TextDocumentModel, origin: HelixRange, target: WordMotionTarget): HelixRange {
  const isPrev =
    target === 'prev_word_start' ||
    target === 'prev_long_word_start' ||
    target === 'prev_sub_word_start';

  const len = doc.length;
  let anchor = origin.anchor;
  let head = origin.head;

  // Read character immediately behind `head` in the motion direction
  const peekPrev = (idx: number): string | null => {
    if (isPrev) {
      return idx < len ? doc.charAt(idx) : null;
    }
    return idx > 0 ? doc.charAt(idx - 1) : null;
  };

  // Read character immediately ahead of `head` in the motion direction
  const peekNext = (idx: number): string | null => {
    if (isPrev) {
      return idx > 0 ? doc.charAt(idx - 1) : null;
    }
    return idx < len ? doc.charAt(idx) : null;
  };

  const step = (idx: number): number => (isPrev ? Math.max(0, idx - 1) : Math.min(len, idx + 1));

  let prevCh = peekPrev(head);

  // Skip any initial newline characters (exact match to Helix movement.rs)
  let skippedNewline = false;
  while (true) {
    const ch = peekNext(head);
    if (ch !== null && isLineEnding(ch)) {
      prevCh = ch;
      head = step(head);
      skippedNewline = true;
    } else {
      break;
    }
  }
  if (skippedNewline && prevCh !== null && isLineEnding(prevCh)) {
    anchor = head;
  }

  const headStart = head;
  while (true) {
    const nextCh = peekNext(head);
    if (nextCh === null) break;

    if (prevCh === null || reachedWordTarget(target, prevCh, nextCh)) {
      if (head === headStart) {
        anchor = head;
      } else {
        break;
      }
    }
    prevCh = nextCh;
    head = step(head);
  }

  return { anchor, head };
}

function wordMoveSingle(
  doc: TextDocumentModel,
  range: HelixRange,
  count: number,
  target: WordMotionTarget,
  extend: boolean,
): HelixRange {
  const isPrev =
    target === 'prev_word_start' ||
    target === 'prev_long_word_start' ||
    target === 'prev_sub_word_start';

  const len = doc.length;
  if (len === 0) return { anchor: 0, head: 0 };

  // Special-case early-out at document edges
  if ((isPrev && range.head === 0) || (!isPrev && range.head >= len)) {
    return range;
  }

  // Exact Helix block-cursor preparation from `helix-core/src/movement.rs::word_move`
  let startRange: HelixRange;
  if (isPrev) {
    if (range.anchor < range.head) {
      startRange = { anchor: range.head, head: doc.prevCharOffset(range.head) };
    } else {
      startRange = { anchor: doc.nextCharOffset(range.head), head: range.head };
    }
  } else {
    if (range.anchor < range.head) {
      startRange = { anchor: doc.prevCharOffset(range.head), head: range.head };
    } else {
      startRange = { anchor: range.head, head: doc.nextCharOffset(range.head) };
    }
  }

  let current = startRange;
  for (let i = 0; i < count; i++) {
    const next = rangeToWordTarget(doc, current, target);
    if (next.anchor === current.anchor && next.head === current.head) {
      break;
    }
    current = next;
  }

  if (extend) {
    // Extend original selection anchor to the new target cursor
    const targetCursor = rangeCursor(current, doc);
    return putCursor(range, targetCursor, true, doc);
  }

  return current;
}

export function moveWordMotion(
  selections: SelectionSet,
  doc: TextDocumentModel,
  kind: 'next_start' | 'next_end' | 'prev_start',
  longWord: boolean,
  count: number,
  extend: boolean,
): SelectionSet {
  const target: WordMotionTarget =
    kind === 'next_start'
      ? longWord
        ? 'next_long_word_start'
        : 'next_word_start'
      : kind === 'next_end'
        ? longWord
          ? 'next_long_word_end'
          : 'next_word_end'
        : longWord
          ? 'prev_long_word_start'
          : 'prev_word_start';

  return selections.map((r) => wordMoveSingle(doc, r, count, target, extend), doc);
}

/**
 * Subword motions (`Alt-w`, `Alt-e`, `Alt-b`) — exact Helix port for camelCase & snake_case.
 */
export function moveSubWordMotion(
  selections: SelectionSet,
  doc: TextDocumentModel,
  kind: 'next_start' | 'next_end' | 'prev_start',
  count: number,
  extend: boolean,
): SelectionSet {
  const target: WordMotionTarget =
    kind === 'next_start'
      ? 'next_sub_word_start'
      : kind === 'next_end'
        ? 'next_sub_word_end'
        : 'prev_sub_word_start';

  return selections.map((r) => wordMoveSingle(doc, r, count, target, extend), doc);
}

/**
 * Helix find/till character motions (`f`, `F`, `t`, `T`).
 * Unlike Vim, Helix character finds cross line boundaries!
 */
export function findCharMotion(
  selections: SelectionSet,
  doc: TextDocumentModel,
  char: string,
  direction: 'next' | 'prev',
  till: boolean,
  count: number,
  extend: boolean,
): SelectionSet {
  if (!char) return selections;

  return selections.map((r) => {
    const startCursor = rangeCursor(r, doc);
    let pos = startCursor;
    let found = -1;

    if (direction === 'next') {
      let remaining = count;
      let searchIdx = doc.nextCharOffset(pos);
      // If till and next char is already the target, start one further like Helix
      if (till && searchIdx < doc.length && doc.charAt(searchIdx) === char) {
        searchIdx = doc.nextCharOffset(searchIdx);
      }
      while (searchIdx < doc.length) {
        if (doc.charAt(searchIdx) === char) {
          remaining--;
          if (remaining === 0) {
            found = till ? doc.prevCharOffset(searchIdx) : searchIdx;
            break;
          }
        }
        searchIdx = doc.nextCharOffset(searchIdx);
      }
      if (found === -1) return r;
      if (extend) {
        return putCursor(r, found, true, doc);
      }
      return { anchor: startCursor, head: doc.nextCharOffset(found) };
    } else {
      let remaining = count;
      let searchIdx = pos > 0 ? doc.prevCharOffset(pos) : -1;
      if (till && searchIdx >= 0 && doc.charAt(searchIdx) === char) {
        searchIdx = searchIdx > 0 ? doc.prevCharOffset(searchIdx) : -1;
      }
      while (searchIdx >= 0) {
        if (doc.charAt(searchIdx) === char) {
          remaining--;
          if (remaining === 0) {
            found = till ? doc.nextCharOffset(searchIdx) : searchIdx;
            break;
          }
        }
        if (searchIdx === 0) break;
        searchIdx = doc.prevCharOffset(searchIdx);
      }
      if (found === -1) return r;
      if (extend) {
        return putCursor(r, found, true, doc);
      }
      return { anchor: doc.nextCharOffset(startCursor), head: found };
    }
  }, doc);
}

/**
 * Helix `x` (`extend_line_below`):
 * If selection does not yet cover full line(s) including newline, selects current line(s) completely.
 * If it already covers full line(s), extends to include the next `count` line(s).
 */
export function extendLineBelow(selections: SelectionSet, doc: TextDocumentModel, count: number): SelectionSet {
  return selections.map((r) => {
    let from = rangeFrom(r);
    let to = rangeTo(r);
    const startPos = doc.positionAt(from);
    const endOffsetForLine = to > from ? doc.prevCharOffset(to) : to;
    const endPos = doc.positionAt(endOffsetForLine);

    const alreadyFullLines =
      from === doc.lineStart(startPos.line) &&
      to === doc.lineEndIncludingNewline(endPos.line);

    let targetEndLine = endPos.line;
    if (alreadyFullLines) {
      targetEndLine = Math.min(doc.lineCount - 1, endPos.line + count);
    } else if (count > 1) {
      targetEndLine = Math.min(doc.lineCount - 1, endPos.line + count - 1);
    }

    const newFrom = doc.lineStart(startPos.line);
    const newTo = doc.lineEndIncludingNewline(targetEndLine);
    return { anchor: newFrom, head: newTo };
  }, doc);
}

/**
 * Helix `X` (`extend_to_line_bounds`):
 * Extends selection(s) to full line boundaries (preserving direction).
 */
export function extendToLineBounds(selections: SelectionSet, doc: TextDocumentModel): SelectionSet {
  return selections.map((r) => {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const startLine = doc.positionAt(from).line;
    const endLine = doc.positionAt(to > from ? doc.prevCharOffset(to) : to).line;
    const newFrom = doc.lineStart(startLine);
    const newTo = doc.lineEndIncludingNewline(endLine);
    return isForward(r) ? { anchor: newFrom, head: newTo } : { anchor: newTo, head: newFrom };
  }, doc);
}

/**
 * Helix `Alt-x` (`shrink_to_line_bounds`):
 * Shrinks selection(s) to only full lines strictly contained within them.
 */
export function shrinkToLineBounds(selections: SelectionSet, doc: TextDocumentModel): SelectionSet {
  return selections.map((r) => {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const startPos = doc.positionAt(from);
    const endPos = doc.positionAt(to > from ? doc.prevCharOffset(to) : to);

    let firstFullLine = startPos.line;
    if (from > doc.lineStart(startPos.line)) {
      firstFullLine++;
    }
    let lastFullLine = endPos.line;
    if (to < doc.lineEndIncludingNewline(endPos.line)) {
      lastFullLine--;
    }
    if (firstFullLine > lastFullLine) return r;
    const newFrom = doc.lineStart(firstFullLine);
    const newTo = doc.lineEndIncludingNewline(lastFullLine);
    return isForward(r) ? { anchor: newFrom, head: newTo } : { anchor: newTo, head: newFrom };
  }, doc);
}

export function gotoLineStart(selections: SelectionSet, doc: TextDocumentModel, extend: boolean): SelectionSet {
  return selections.map((r) => {
    const line = doc.positionAt(rangeCursor(r, doc)).line;
    return putCursor(r, doc.lineStart(line), extend, doc);
  }, doc);
}

export function gotoFirstNonWhitespace(selections: SelectionSet, doc: TextDocumentModel, extend: boolean): SelectionSet {
  return selections.map((r) => {
    const line = doc.positionAt(rangeCursor(r, doc)).line;
    return putCursor(r, doc.firstNonWhitespaceOffset(line), extend, doc);
  }, doc);
}

export function gotoLineEnd(selections: SelectionSet, doc: TextDocumentModel, extend: boolean, includeNewline = false): SelectionSet {
  return selections.map((r) => {
    const line = doc.positionAt(rangeCursor(r, doc)).line;
    let target = doc.lineEnd(line);
    if (!includeNewline && target > doc.lineStart(line)) {
      // Helix `gl` lands on the last non-newline character of the line
      target = doc.prevCharOffset(target);
    }
    return putCursor(r, target, extend, doc);
  }, doc);
}

export function gotoLineNumber(
  selections: SelectionSet,
  doc: TextDocumentModel,
  oneBasedLine: number,
  extend: boolean,
): SelectionSet {
  const line = Math.max(0, Math.min(doc.lineCount - 1, oneBasedLine - 1));
  const offset = doc.lineStart(line);
  if (extend) {
    return selections.map((r) => putCursor(r, offset, true, doc), doc);
  }
  return SelectionSet.single(pointRange(offset, doc));
}

export function gotoLastLine(selections: SelectionSet, doc: TextDocumentModel, extend: boolean): SelectionSet {
  // Helix `ge`: last non-empty line (if file ends with trailing newline, go to lineCount - 2 if last line is empty)
  let targetLine = doc.lineCount - 1;
  if (targetLine > 0 && doc.lineText(targetLine).length === 0) {
    targetLine--;
  }
  const offset = doc.lineStart(targetLine);
  if (extend) {
    return selections.map((r) => putCursor(r, offset, true, doc), doc);
  }
  return SelectionSet.single(pointRange(offset, doc));
}

export function gotoColumn(
  selections: SelectionSet,
  doc: TextDocumentModel,
  oneBasedColumn: number,
  extend: boolean,
): SelectionSet {
  const col = Math.max(0, oneBasedColumn - 1);
  return selections.map((r) => {
    const line = doc.positionAt(rangeCursor(r, doc)).line;
    const start = doc.lineStart(line);
    const end = doc.lineEnd(line);
    const target = Math.min(start + col, end);
    return putCursor(r, target, extend, doc);
  }, doc);
}

export function gotoViewportLine(
  selections: SelectionSet,
  doc: TextDocumentModel,
  viewport: ViewportInfo,
  where: 'top' | 'center' | 'bottom',
  extend: boolean,
): SelectionSet {
  let line = viewport.topLine;
  if (where === 'center') {
    line = Math.floor((viewport.topLine + viewport.bottomLine) / 2);
  } else if (where === 'bottom') {
    line = viewport.bottomLine;
  }
  line = Math.max(0, Math.min(doc.lineCount - 1, line));
  const offset = doc.lineStart(line);
  if (extend) {
    return selections.map((r) => putCursor(r, offset, true, doc), doc);
  }
  return SelectionSet.single(pointRange(offset, doc));
}

export function gotoParagraph(
  selections: SelectionSet,
  doc: TextDocumentModel,
  direction: 'next' | 'prev',
  count: number,
  extend: boolean,
): SelectionSet {
  const isBlank = (line: number) => doc.lineText(line).trim().length === 0;

  return selections.map((r) => {
    let line = doc.positionAt(rangeCursor(r, doc)).line;
    for (let step = 0; step < count; step++) {
      if (direction === 'next') {
        while (line < doc.lineCount - 1 && isBlank(line)) line++;
        while (line < doc.lineCount - 1 && !isBlank(line)) line++;
      } else {
        if (line > 0) line--;
        while (line > 0 && isBlank(line)) line--;
        while (line > 0 && !isBlank(line - 1)) line--;
      }
    }
    return putCursor(r, doc.lineStart(line), extend, doc);
  }, doc);
}

export function selectAll(doc: TextDocumentModel): SelectionSet {
  return SelectionSet.single({ anchor: 0, head: doc.length });
}
