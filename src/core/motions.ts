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

export function categorizeChar(ch: string, longWord = false): CharCategory {
  if (ch === '\n' || ch === '\r') return 'newline';
  if (ch === ' ' || ch === '\t' || /\s/.test(ch)) return 'whitespace';
  if (longWord) return 'word';
  if (/[\p{L}\p{N}_]/u.test(ch)) return 'word';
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
 * Helix word motion (`w`, `W`, `e`, `E`, `b`, `B`).
 * Matches `helix-core/src/movement.rs`:
 * - Normal mode creates a new selection spanning the moved word segment.
 * - Select mode (`extend = true`) preserves the existing anchor and moves head.
 */
export function moveWordMotion(
  selections: SelectionSet,
  doc: TextDocumentModel,
  kind: 'next_start' | 'next_end' | 'prev_start',
  longWord: boolean,
  count: number,
  extend: boolean,
): SelectionSet {
  return selections.map((r) => {
    let current = r;
    for (let i = 0; i < count; i++) {
      current = stepSingleWord(current, doc, kind, longWord, extend);
    }
    return current;
  }, doc);
}

function stepSingleWord(
  r: HelixRange,
  doc: TextDocumentModel,
  kind: 'next_start' | 'next_end' | 'prev_start',
  longWord: boolean,
  extend: boolean,
): HelixRange {
  const len = doc.length;
  if (len === 0) return { anchor: 0, head: 0 };

  if (kind === 'next_start') {
    // If already a multi-char forward selection (not extending), advance from head;
    // for a 1-char block cursor, start at the cursor character itself!
    const isMultiCharForward = isForward(r) && r.head > doc.nextCharOffset(r.anchor);
    const startPos = isMultiCharForward && !extend ? r.head : rangeCursor(r, doc);
    let pos = Math.min(startPos, len);
    if (pos >= len) return r;

    const segStart = extend ? r.anchor : pos;
    // If starting on a newline, cross newlines first
    if (categorizeChar(doc.charAt(pos), longWord) === 'newline') {
      pos = doc.nextCharOffset(pos);
      while (pos < len && categorizeChar(doc.charAt(pos), longWord) === 'whitespace') {
        pos = doc.nextCharOffset(pos);
      }
      return { anchor: segStart, head: Math.max(pos, doc.nextCharOffset(startPos)) };
    }

    const startCat = categorizeChar(doc.charAt(pos), longWord);
    // Advance over same category (word or punctuation)
    if (startCat !== 'whitespace') {
      while (pos < len && categorizeChar(doc.charAt(pos), longWord) === startCat) {
        pos = doc.nextCharOffset(pos);
      }
    }
    // Advance over trailing horizontal whitespace
    while (pos < len && categorizeChar(doc.charAt(pos), longWord) === 'whitespace') {
      pos = doc.nextCharOffset(pos);
    }

    const head = Math.min(len, Math.max(pos, doc.nextCharOffset(startPos)));
    return extend ? { anchor: r.anchor, head } : { anchor: startPos, head };
  }

  if (kind === 'next_end') {
    const isMultiCharForward = isForward(r) && r.head > doc.nextCharOffset(r.anchor);
    const startPos = isMultiCharForward && !extend ? r.head : rangeCursor(r, doc);
    let pos = Math.min(startPos, len);
    if (pos >= len) return r;

    // Skip whitespace & newlines first
    while (pos < len) {
      const cat = categorizeChar(doc.charAt(pos), longWord);
      if (cat !== 'whitespace' && cat !== 'newline') break;
      pos = doc.nextCharOffset(pos);
    }
    if (pos >= len) {
      return extend ? { anchor: r.anchor, head: len } : { anchor: startPos, head: len };
    }

    const cat = categorizeChar(doc.charAt(pos), longWord);
    while (pos < len && categorizeChar(doc.charAt(pos), longWord) === cat) {
      pos = doc.nextCharOffset(pos);
    }
    return extend ? { anchor: r.anchor, head: pos } : { anchor: startPos, head: pos };
  }

  // prev_start (`b` / `B`)
  const cursor = !isForward(r) && r.anchor > r.head && !extend ? r.head : rangeCursor(r, doc);
  let pos = cursor;
  if (pos <= 0) return extend ? { anchor: r.anchor, head: 0 } : pointRange(0, doc);

  const anchorEnd = extend ? r.anchor : pos;
  pos = doc.prevCharOffset(pos);

  // Skip whitespace and newlines backwards
  while (pos > 0) {
    const cat = categorizeChar(doc.charAt(pos), longWord);
    if (cat !== 'whitespace' && cat !== 'newline') break;
    pos = doc.prevCharOffset(pos);
  }

  const cat = categorizeChar(doc.charAt(pos), longWord);
  if (cat !== 'whitespace' && cat !== 'newline') {
    while (pos > 0 && categorizeChar(doc.charAt(doc.prevCharOffset(pos)), longWord) === cat) {
      pos = doc.prevCharOffset(pos);
    }
  }

  return extend ? { anchor: r.anchor, head: pos } : { anchor: Math.max(anchorEnd, doc.nextCharOffset(pos)), head: pos };
}

/**
 * Subword motions (`Alt-w`, `Alt-e`, `Alt-b`) — handles camelCase, PascalCase, snake_case!
 */
export function moveSubWordMotion(
  selections: SelectionSet,
  doc: TextDocumentModel,
  kind: 'next_start' | 'next_end' | 'prev_start',
  count: number,
  extend: boolean,
): SelectionSet {
  const isUpper = (c: string) => /[A-Z]/.test(c);
  const isLower = (c: string) => /[a-z]/.test(c);
  const isDigit = (c: string) => /[0-9]/.test(c);
  const isSubWordChar = (c: string) => /[A-Za-z0-9]/.test(c);

  const isBoundaryForward = (i: number): boolean => {
    if (i <= 0 || i >= doc.length) return true;
    const prev = doc.charAt(i - 1);
    const cur = doc.charAt(i);
    if (!isSubWordChar(prev) && isSubWordChar(cur)) return true;
    if (isSubWordChar(prev) && !isSubWordChar(cur)) return true;
    if (isLower(prev) && isUpper(cur)) return true;
    if (isUpper(prev) && isUpper(cur) && i + 1 < doc.length && isLower(doc.charAt(i + 1))) return true;
    if (isDigit(prev) !== isDigit(cur) && isSubWordChar(prev) && isSubWordChar(cur)) return true;
    return false;
  };

  return selections.map((r) => {
    let cur = r;
    for (let step = 0; step < count; step++) {
      const isMultiCharForward = isForward(cur) && cur.head > doc.nextCharOffset(cur.anchor);
      if (kind === 'next_start') {
        const start = isMultiCharForward && !extend ? cur.head : rangeCursor(cur, doc);
        let p = start;
        if (p >= doc.length) break;
        p++;
        while (p < doc.length && !isBoundaryForward(p)) p++;
        while (p < doc.length && (doc.charAt(p) === '_' || doc.charAt(p) === ' ' || doc.charAt(p) === '\t')) p++;
        cur = extend ? { anchor: cur.anchor, head: p } : { anchor: start, head: p };
      } else if (kind === 'next_end') {
        const start = isMultiCharForward && !extend ? cur.head : rangeCursor(cur, doc);
        let p = start;
        while (p < doc.length && !isSubWordChar(doc.charAt(p))) p++;
        if (p < doc.length) {
          p++;
          while (p < doc.length && isSubWordChar(doc.charAt(p)) && !isBoundaryForward(p)) p++;
        }
        cur = extend ? { anchor: cur.anchor, head: p } : { anchor: start, head: p };
      } else {
        const start = !isForward(cur) && cur.anchor > cur.head && !extend ? cur.head : rangeCursor(cur, doc);
        let p = start;
        if (p <= 0) break;
        p--;
        while (p > 0 && !isSubWordChar(doc.charAt(p))) p--;
        while (p > 0 && isSubWordChar(doc.charAt(p - 1)) && !isBoundaryForward(p)) p--;
        cur = extend ? { anchor: cur.anchor, head: p } : { anchor: Math.max(start, p + 1), head: p };
      }
    }
    return cur;
  }, doc);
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
