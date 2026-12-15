import { TextDocumentModel } from './document';
import {
  caretRange,
  ensureNonEmpty,
  isForward,
  pointRange,
  rangeCursor,
  rangeFrom,
  rangeTo,
  SelectionSet,
} from './selection';
import { HelixRange, TextEdit } from './types';

/**
 * Pure core editing & multi-selection transformation operations matching native Helix.
 * Every operation returns `{ edits, nextSelections, yanked? }` so it works identically in unit tests and VS Code.
 */

export interface EditOutcome {
  edits: TextEdit[];
  nextSelections: SelectionSet;
  yanked?: string[];
  highlighted?: { start: number; end: number }[];
}

/**
 * Delete all selections (`d`, `Alt-d`, `c`, `Alt-c`).
 * When `forInsert` is true (`c` / `Alt-c`), returns zero-width carets for Insert mode.
 */
export function deleteSelections(
  selections: SelectionSet,
  doc: TextDocumentModel,
  forInsert = false,
): EditOutcome {
  const yanked: string[] = [];
  const edits: TextEdit[] = [];
  const nextRanges: HelixRange[] = [];

  let cumulativeRemoved = 0;
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    yanked.push(doc.slice(from, to));
    edits.push({ start: from, end: to, newText: '' });

    const newOffset = Math.max(0, from - cumulativeRemoved);
    cumulativeRemoved += to - from;
    if (forInsert) {
      nextRanges.push({ anchor: newOffset, head: newOffset });
    } else {
      nextRanges.push({ anchor: newOffset, head: newOffset });
    }
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  const finalRanges = forInsert
    ? nextRanges.map((r) => caretRange(r.anchor, nextDoc))
    : nextRanges.map((r) => {
        // Clamp to EOF or 1-char block cursor
        const pos = Math.min(r.anchor, nextDoc.length);
        return pointRange(pos, nextDoc);
      });

  return {
    edits,
    yanked,
    nextSelections: new SelectionSet(finalRanges, selections.primaryIndex).normalize(nextDoc, !forInsert),
  };
}

/**
 * Yank all selections (`y`).
 */
export function yankSelections(selections: SelectionSet, doc: TextDocumentModel): EditOutcome {
  const yanked = selections.ranges.map((r) => doc.slice(rangeFrom(r), rangeTo(r)));
  const highlighted = selections.ranges.map((r) => ({ start: rangeFrom(r), end: rangeTo(r) }));
  return {
    edits: [],
    nextSelections: selections,
    yanked,
    highlighted,
  };
}

/**
 * Replace every non-newline character in each selection with `char` (`r<char>`).
 */
export function replaceWithChar(
  selections: SelectionSet,
  doc: TextDocumentModel,
  char: string,
): EditOutcome {
  const edits: TextEdit[] = [];
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const orig = doc.slice(from, to);
    let replaced = '';
    for (let i = 0; i < orig.length; i++) {
      const ch = orig[i];
      if (ch === '\n' || ch === '\r') {
        replaced += ch;
      } else {
        replaced += char;
      }
    }
    edits.push({ start: from, end: to, newText: replaced });
  }
  return { edits, nextSelections: selections };
}

/**
 * Replace each selection with yanked register values (`R`).
 */
export function replaceWithYanked(
  selections: SelectionSet,
  doc: TextDocumentModel,
  values: string[],
  count = 1,
): EditOutcome {
  if (values.length === 0) return { edits: [], nextSelections: selections };

  const edits: TextEdit[] = [];
  const nextRanges: HelixRange[] = [];
  let delta = 0;

  for (let i = 0; i < selections.ranges.length; i++) {
    const r = selections.ranges[i];
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const val = (values[i % values.length] ?? '').repeat(count);
    edits.push({ start: from, end: to, newText: val });

    const newStart = from + delta;
    const newEnd = newStart + val.length;
    delta += val.length - (to - from);
    nextRanges.push({ anchor: newStart, head: newEnd });
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
  };
}

/**
 * Helix paste after (`p`) or paste before (`P`).
 * Matches native Helix:
 * - If a yanked entry ends with `\n`, it pastes linewise (below line for `p`, above line for `P`).
 * - Otherwise pastes inline immediately after `to` (`p`) or before `from` (`P`).
 * - Selects the pasted text!
 */
export function pasteValues(
  selections: SelectionSet,
  doc: TextDocumentModel,
  values: string[],
  before: boolean,
  count = 1,
  eol: '\n' | '\r\n' = '\n',
): EditOutcome {
  if (values.length === 0) return { edits: [], nextSelections: selections };

  const edits: TextEdit[] = [];
  const pendingRanges: { insertAt: number; len: number; linewisePrefixLen: number }[] = [];

  for (let i = 0; i < selections.ranges.length; i++) {
    const r = selections.ranges[i];
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const raw = values[i % values.length] ?? '';
    const text = raw.repeat(count);
    const isLinewise = raw.endsWith('\n');

    if (isLinewise) {
      if (before) {
        const line = doc.positionAt(from).line;
        const insertAt = doc.lineStart(line);
        edits.push({ start: insertAt, end: insertAt, newText: text });
        pendingRanges.push({ insertAt, len: text.length, linewisePrefixLen: 0 });
      } else {
        const endLine = doc.positionAt(to > from ? doc.prevCharOffset(to) : to).line;
        const lineEndIncl = doc.lineEndIncludingNewline(endLine);
        // If last line lacks trailing newline, prepend one and trim trailing newline
        const hasTrailingNewline = lineEndIncl > doc.lineEnd(endLine);
        if (hasTrailingNewline) {
          edits.push({ start: lineEndIncl, end: lineEndIncl, newText: text });
          pendingRanges.push({ insertAt: lineEndIncl, len: text.length, linewisePrefixLen: 0 });
        } else {
          const withoutLastNl = text.endsWith('\r\n')
            ? text.slice(0, -2)
            : text.endsWith('\n')
              ? text.slice(0, -1)
              : text;
          const inserted = eol + withoutLastNl;
          edits.push({ start: lineEndIncl, end: lineEndIncl, newText: inserted });
          pendingRanges.push({ insertAt: lineEndIncl, len: withoutLastNl.length, linewisePrefixLen: eol.length });
        }
      }
    } else {
      const insertAt = before ? from : to;
      edits.push({ start: insertAt, end: insertAt, newText: text });
      pendingRanges.push({ insertAt, len: text.length, linewisePrefixLen: 0 });
    }
  }

  // Sort edits stably and compute shifted selection ranges
  const indexed = edits.map((e, idx) => ({ edit: e, meta: pendingRanges[idx], idx }));
  indexed.sort((a, b) => a.edit.start - b.edit.start || a.idx - b.idx);

  let shift = 0;
  const nextRanges: HelixRange[] = new Array(selections.ranges.length);
  for (const item of indexed) {
    const start = item.meta.insertAt + shift + item.meta.linewisePrefixLen;
    const end = start + item.meta.len;
    nextRanges[item.idx] = { anchor: start, head: end };
    shift += item.edit.newText.length;
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
  };
}

/**
 * Case transformations: `~` (switch), `` ` `` (lowercase), `Alt-`` (uppercase).
 */
export function transformCase(
  selections: SelectionSet,
  doc: TextDocumentModel,
  mode: 'switch' | 'lower' | 'upper',
): EditOutcome {
  const edits: TextEdit[] = [];
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const text = doc.slice(from, to);
    let out: string;
    if (mode === 'lower') {
      out = text.toLowerCase();
    } else if (mode === 'upper') {
      out = text.toUpperCase();
    } else {
      out = [...text]
        .map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()))
        .join('');
    }
    edits.push({ start: from, end: to, newText: out });
  }
  return { edits, nextSelections: selections };
}

/**
 * Helix `Ctrl-a` (`increment`) and `Ctrl-x` (`decrement`).
 * Supports signed decimal, hex (`0x`), binary (`0b`), octal (`0o`), and booleans (`true`/`false`),
 * searching under cursor or forward on the current line!
 */
export function incrementOrDecrement(
  selections: SelectionSet,
  doc: TextDocumentModel,
  delta: number,
): EditOutcome {
  const edits: TextEdit[] = [];
  const nextRanges: HelixRange[] = [];
  const tokenRegex = /0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|-?\d+|\b(?:true|false)\b/g;

  let shift = 0;
  for (const r of selections.ranges) {
    const cursor = rangeCursor(r, doc);
    const line = doc.positionAt(cursor).line;
    const lineStart = doc.lineStart(line);
    const lineText = doc.lineText(line);
    const col = cursor - lineStart;

    tokenRegex.lastIndex = 0;
    let found: { start: number; end: number; text: string } | null = null;
    let m: RegExpExecArray | null;
    while ((m = tokenRegex.exec(lineText)) !== null) {
      const mStart = m.index;
      const mEnd = m.index + m[0].length;
      if (mEnd > col) {
        found = { start: lineStart + mStart, end: lineStart + mEnd, text: m[0] };
        break;
      }
    }

    if (!found) {
      nextRanges.push({ anchor: r.anchor + shift, head: r.head + shift });
      continue;
    }

    let replacement = found.text;
    if (found.text === 'true' || found.text === 'false') {
      replacement = Math.abs(delta) % 2 === 1 ? (found.text === 'true' ? 'false' : 'true') : found.text;
    } else if (/^0[xX]/.test(found.text)) {
      const prefix = found.text.slice(0, 2);
      const digits = found.text.slice(2);
      const isUpper = /[A-F]/.test(digits) && !/[a-f]/.test(digits);
      const val = Math.max(0, parseInt(digits, 16) + delta);
      let formatted = val.toString(16);
      if (isUpper) formatted = formatted.toUpperCase();
      if (digits.startsWith('0') && formatted.length < digits.length) {
        formatted = formatted.padStart(digits.length, '0');
      }
      replacement = prefix + formatted;
    } else if (/^0[bB]/.test(found.text)) {
      const prefix = found.text.slice(0, 2);
      const digits = found.text.slice(2);
      const val = Math.max(0, parseInt(digits, 2) + delta);
      let formatted = val.toString(2);
      if (digits.startsWith('0') && formatted.length < digits.length) {
        formatted = formatted.padStart(digits.length, '0');
      }
      replacement = prefix + formatted;
    } else if (/^0[oO]/.test(found.text)) {
      const prefix = found.text.slice(0, 2);
      const digits = found.text.slice(2);
      const val = Math.max(0, parseInt(digits, 8) + delta);
      replacement = prefix + val.toString(8);
    } else {
      const val = parseInt(found.text, 10) + delta;
      replacement = String(val);
    }

    edits.push({ start: found.start, end: found.end, newText: replacement });
    const newEnd = found.start + shift + replacement.length;
    shift += replacement.length - (found.end - found.start);
    nextRanges.push({ anchor: Math.max(0, newEnd - 1), head: newEnd });
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
  };
}

/**
 * Indent (`>`) or Unindent (`<`) all lines touched by selections.
 */
export function indentSelections(
  selections: SelectionSet,
  doc: TextDocumentModel,
  direction: 'indent' | 'unindent',
  count: number,
  tabSize: number,
  insertSpaces: boolean,
): EditOutcome {
  const lines = new Set<number>();
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const startLine = doc.positionAt(from).line;
    const endOffset = to > from && doc.charAt(to - 1) === '\n' ? to - 1 : to > from ? to - 1 : to;
    const endLine = doc.positionAt(Math.max(from, endOffset)).line;
    for (let l = startLine; l <= endLine; l++) {
      lines.add(l);
    }
  }

  const indentUnit = insertSpaces ? ' '.repeat(tabSize) : '\t';
  const sortedLines = [...lines].sort((a, b) => a - b);
  const edits: TextEdit[] = [];

  for (const line of sortedLines) {
    const start = doc.lineStart(line);
    const text = doc.lineText(line);
    if (direction === 'indent') {
      if (text.length === 0 && sortedLines.length > 1) continue;
      edits.push({ start, end: start, newText: indentUnit.repeat(count) });
    } else {
      let removeLen = 0;
      for (let step = 0; step < count; step++) {
        if (text[removeLen] === '\t') {
          removeLen += 1;
        } else {
          let spaces = 0;
          while (spaces < tabSize && text[removeLen + spaces] === ' ') {
            spaces++;
          }
          if (spaces === 0) break;
          removeLen += spaces;
        }
      }
      if (removeLen > 0) {
        edits.push({ start, end: start + removeLen, newText: '' });
      }
    }
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  // Adjust selections by edit deltas
  const adjust = (offset: number): number => {
    let shift = 0;
    for (const e of edits) {
      if (e.start <= offset) {
        const delta = e.newText.length - (e.end - e.start);
        if (e.end <= offset) shift += delta;
        else shift -= offset - e.start;
      }
    }
    return Math.max(0, Math.min(offset + shift, nextDoc.length));
  };

  const nextRanges = selections.ranges.map((r) => ({
    anchor: adjust(r.anchor),
    head: adjust(r.head),
  }));

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
  };
}

/**
 * Join lines (`J` = join with space, `Alt-J` = join & select the joining spaces).
 */
export function joinLines(
  selections: SelectionSet,
  doc: TextDocumentModel,
  selectSpaces = false,
): EditOutcome {
  const edits: TextEdit[] = [];
  const spacePositions: number[] = [];

  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const startLine = doc.positionAt(from).line;
    const endOffset = to > from ? doc.prevCharOffset(to) : to;
    let endLine = doc.positionAt(endOffset).line;
    if (endLine === startLine && startLine < doc.lineCount - 1) {
      endLine = startLine + 1;
    }

    for (let l = startLine; l < endLine; l++) {
      const lineEnd = doc.lineEnd(l);
      const nextFirstNonWs = doc.firstNonWhitespaceOffset(l + 1);
      const prevChar = lineEnd > doc.lineStart(l) ? doc.charAt(lineEnd - 1) : '';
      const sep = prevChar === ' ' || prevChar === '\t' || doc.lineText(l).length === 0 ? '' : ' ';
      edits.push({ start: lineEnd, end: nextFirstNonWs, newText: sep });
      if (selectSpaces && sep.length > 0) {
        spacePositions.push(lineEnd);
      }
    }
  }

  // Deduplicate edits at same start
  const uniqueEdits = new Map<number, TextEdit>();
  for (const e of edits) uniqueEdits.set(e.start, e);
  const sortedEdits = [...uniqueEdits.values()].sort((a, b) => a.start - b.start);

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(sortedEdits);

  if (selectSpaces && sortedEdits.length > 0) {
    let shift = 0;
    const spaceRanges: HelixRange[] = [];
    for (const e of sortedEdits) {
      if (e.newText.length > 0) {
        const pos = e.start + shift;
        spaceRanges.push({ anchor: pos, head: pos + e.newText.length });
      }
      shift += e.newText.length - (e.end - e.start);
    }
    if (spaceRanges.length > 0) {
      return {
        edits: sortedEdits,
        nextSelections: new SelectionSet(spaceRanges, 0).normalize(nextDoc),
      };
    }
  }

  const adjust = (offset: number): number => {
    let shift = 0;
    for (const e of sortedEdits) {
      if (e.end <= offset) shift += e.newText.length - (e.end - e.start);
      else if (e.start < offset) shift += e.newText.length - (offset - e.start);
    }
    return Math.max(0, Math.min(offset + shift, nextDoc.length));
  };

  return {
    edits: sortedEdits,
    nextSelections: selections.map(
      (r) => ({ anchor: adjust(r.anchor), head: adjust(r.head) }),
      nextDoc,
    ),
  };
}

/**
 * Helix `&` (`align_selections`): Align all selections vertically to the rightmost column.
 */
export function alignSelections(selections: SelectionSet, doc: TextDocumentModel): EditOutcome {
  if (selections.length <= 1) return { edits: [], nextSelections: selections };

  // Group selections per line to handle multiple selections on the same line sequentially
  const entries = selections.ranges.map((r, idx) => {
    const from = rangeFrom(r);
    const pos = doc.positionAt(from);
    return { r, idx, from, line: pos.line, col: pos.character };
  });

  // Assign column group index per line (0th selection on each line aligns together, 1st together, etc.)
  const lineCounts = new Map<number, number>();
  const grouped = entries.map((e) => {
    const colGroup = lineCounts.get(e.line) ?? 0;
    lineCounts.set(e.line, colGroup + 1);
    return { ...e, colGroup };
  });

  const maxGroup = Math.max(...grouped.map((g) => g.colGroup));
  const edits: TextEdit[] = [];
  const lineExtraShift = new Map<number, number>();

  for (let grp = 0; grp <= maxGroup; grp++) {
    const members = grouped.filter((g) => g.colGroup === grp);
    const maxCol = Math.max(...members.map((m) => m.col + (lineExtraShift.get(m.line) ?? 0)));
    for (const m of members) {
      const currentCol = m.col + (lineExtraShift.get(m.line) ?? 0);
      const pad = maxCol - currentCol;
      if (pad > 0) {
        edits.push({ start: m.from, end: m.from, newText: ' '.repeat(pad) });
        lineExtraShift.set(m.line, (lineExtraShift.get(m.line) ?? 0) + pad);
      }
    }
  }

  edits.sort((a, b) => a.start - b.start);
  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  const adjust = (offset: number): number => {
    let shift = 0;
    for (const e of edits) {
      if (e.start <= offset) shift += e.newText.length;
    }
    return offset + shift;
  };

  return {
    edits,
    nextSelections: selections.map(
      (r) => ({ anchor: adjust(r.anchor), head: adjust(r.head) }),
      nextDoc,
    ),
  };
}

/**
 * Helix `_` (`trim_selections`): Trim leading and trailing whitespace from each selection.
 */
export function trimSelections(selections: SelectionSet, doc: TextDocumentModel): SelectionSet {
  return selections.map((r) => {
    let from = rangeFrom(r);
    let to = rangeTo(r);
    while (from < to && /\s/.test(doc.charAt(from))) from++;
    while (to > from && /\s/.test(doc.charAt(to - 1))) to--;
    if (from === to) return ensureNonEmpty({ anchor: from, head: from }, doc);
    return isForward(r) ? { anchor: from, head: to } : { anchor: to, head: from };
  }, doc);
}

/**
 * Helix `C` (`copy_selection_on_next_line`) / `Alt-C` (`copy_selection_on_prev_line`).
 */
export function copySelectionOnLine(
  selections: SelectionSet,
  doc: TextDocumentModel,
  direction: 'next' | 'prev',
  count = 1,
): SelectionSet {
  const newRanges = [...selections.ranges];
  const step = direction === 'next' ? 1 : -1;

  for (let c = 0; c < count; c++) {
    const source = newRanges[newRanges.length - 1];
    const fromPos = doc.positionAt(rangeFrom(source));
    const toPos = doc.positionAt(rangeTo(source));
    const spanLines = toPos.line - fromPos.line;

    let candidateLine = fromPos.line + step * (spanLines + 1);
    while (candidateLine >= 0 && candidateLine + spanLines < doc.lineCount) {
      const targetStartLineLen = doc.lineEnd(candidateLine) - doc.lineStart(candidateLine);
      const targetEndLineLen = doc.lineEnd(candidateLine + spanLines) - doc.lineStart(candidateLine + spanLines);
      if (fromPos.character <= targetStartLineLen && toPos.character <= targetEndLineLen + 1) {
        const newFrom = Math.min(doc.lineStart(candidateLine) + fromPos.character, doc.lineEndIncludingNewline(candidateLine));
        const newTo = Math.min(
          doc.lineStart(candidateLine + spanLines) + toPos.character,
          doc.lineEndIncludingNewline(candidateLine + spanLines),
        );
        const copied = isForward(source) ? { anchor: newFrom, head: newTo } : { anchor: newTo, head: newFrom };
        newRanges.push(copied);
        break;
      }
      candidateLine += step;
    }
  }

  return new SelectionSet(newRanges, newRanges.length - 1).normalize(doc);
}

/**
 * Helix `Alt-(` / `Alt-)` (`rotate_selection_contents_backward` / `forward`).
 */
export function rotateSelectionContents(
  selections: SelectionSet,
  doc: TextDocumentModel,
  direction: 'backward' | 'forward',
  count = 1,
): EditOutcome {
  const n = selections.length;
  if (n <= 1) return { edits: [], nextSelections: selections };

  const texts = selections.ranges.map((r) => doc.slice(rangeFrom(r), rangeTo(r)));
  const shiftCount = ((count % n) + n) % n;
  const rotated = texts.map((_, i) => {
    const srcIdx = direction === 'backward' ? (i + shiftCount) % n : (i - shiftCount + n) % n;
    return texts[srcIdx];
  });

  const edits: TextEdit[] = [];
  const nextRanges: HelixRange[] = [];
  let delta = 0;

  for (let i = 0; i < n; i++) {
    const r = selections.ranges[i];
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const newText = rotated[i];
    edits.push({ start: from, end: to, newText });

    const newFrom = from + delta;
    const newTo = newFrom + newText.length;
    delta += newText.length - (to - from);
    nextRanges.push(isForward(r) ? { anchor: newFrom, head: newTo } : { anchor: newTo, head: newFrom });
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
  };
}

/**
 * Detect whether a line opens a new indented block (e.g. `fn main() {`, `if x {`, `def f():`, `case .A:`, `[`, `(`),
 * ignoring trailing single-line comments.
 */
function lineOpensBlock(lineText: string): boolean {
  // Strip trailing // or # comment (outside simple quotes)
  let stripped = lineText;
  let inQuote: string | null = null;
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i];
    if (inQuote) {
      if (ch === '\\') {
        i++;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inQuote = ch;
    } else if (ch === '/' && lineText[i + 1] === '/') {
      stripped = lineText.slice(0, i);
      break;
    } else if (ch === '#') {
      stripped = lineText.slice(0, i);
      break;
    }
  }
  const trimmed = stripped.trimEnd();
  if (!trimmed) return false;
  const last = trimmed[trimmed.length - 1];
  return last === '{' || last === '(' || last === '[' || last === ':';
}

/**
 * Helix `o` (`open_below`) / `O` (`open_above`) with smart block-aware indentation
 * respecting the file's detected `tabSize` and `insertSpaces`.
 */
export function openNewLine(
  selections: SelectionSet,
  doc: TextDocumentModel,
  above: boolean,
  eol: '\n' | '\r\n' = '\n',
  tabSize = 2,
  insertSpaces = true,
): EditOutcome {
  const indentUnit = insertSpaces ? ' '.repeat(tabSize) : '\t';
  const edits: TextEdit[] = [];
  const nextCarets: HelixRange[] = [];
  let shift = 0;

  for (const r of selections.ranges) {
    const cursor = rangeCursor(r, doc);
    const line = doc.positionAt(cursor).line;
    const lineText = doc.lineText(line);
    const indentMatch = lineText.match(/^[ \t]*/);
    const baseIndent = indentMatch ? indentMatch[0] : '';

    if (above) {
      // If opening above a closing delimiter and the previous line opens a block, indent inside it
      let indent = baseIndent;
      if (line > 0 && /^[}\])]/.test(lineText.trimStart()) && lineOpensBlock(doc.lineText(line - 1))) {
        indent = baseIndent + indentUnit;
      }
      const insertAt = doc.lineStart(line);
      const inserted = indent + eol;
      edits.push({ start: insertAt, end: insertAt, newText: inserted });
      const caretPos = insertAt + shift + indent.length;
      nextCarets.push({ anchor: caretPos, head: caretPos });
      shift += inserted.length;
    } else {
      const indent = lineOpensBlock(lineText) ? baseIndent + indentUnit : baseIndent;
      const insertAt = doc.lineEnd(line);
      const inserted = eol + indent;
      edits.push({ start: insertAt, end: insertAt, newText: inserted });
      const caretPos = insertAt + shift + inserted.length;
      nextCarets.push({ anchor: caretPos, head: caretPos });
      shift += inserted.length;
    }
  }

  return {
    edits,
    nextSelections: new SelectionSet(nextCarets, selections.primaryIndex),
  };
}

/**
 * Compute Insert-mode caret positions for `i`, `a`, `I`, `A`.
 */
export function enterInsertPositions(
  selections: SelectionSet,
  doc: TextDocumentModel,
  kind: 'before' | 'after' | 'line_start' | 'line_end',
): SelectionSet {
  const carets = selections.ranges.map((r) => {
    if (kind === 'before') {
      return caretRange(rangeFrom(r), doc);
    }
    if (kind === 'after') {
      return caretRange(rangeTo(r), doc);
    }
    const line = doc.positionAt(rangeCursor(r, doc)).line;
    if (kind === 'line_start') {
      return caretRange(doc.firstNonWhitespaceOffset(line), doc);
    }
    return caretRange(doc.lineEnd(line), doc);
  });
  return new SelectionSet(carets, selections.primaryIndex).normalize(doc, false);
}

/**
 * Helix `:sort` / `:rsort`:
 * - If multiple selections, sorts the contents of all selections.
 * - If single selection spanning multiple lines, sorts the lines within the selection!
 */
export function sortSelections(
  selections: SelectionSet,
  doc: TextDocumentModel,
  reverse = false,
): EditOutcome {
  if (selections.length > 1) {
    const texts = selections.ranges.map((r) => doc.slice(rangeFrom(r), rangeTo(r)));
    const sorted = [...texts].sort((a, b) => (reverse ? b.localeCompare(a) : a.localeCompare(b)));
    const edits: TextEdit[] = [];
    const nextRanges: HelixRange[] = [];
    let delta = 0;

    for (let i = 0; i < selections.ranges.length; i++) {
      const r = selections.ranges[i];
      const from = rangeFrom(r);
      const to = rangeTo(r);
      const t = sorted[i];
      edits.push({ start: from, end: to, newText: t });
      const newFrom = from + delta;
      const newTo = newFrom + t.length;
      delta += t.length - (to - from);
      nextRanges.push({ anchor: newFrom, head: newTo });
    }

    const nextDoc = new TextDocumentModel(doc.text);
    nextDoc.applyEdits(edits);
    return {
      edits,
      nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
    };
  }

  // Single selection: sort lines within it
  const r = selections.primary;
  const from = rangeFrom(r);
  const to = rangeTo(r);
  const text = doc.slice(from, to);
  const trailingNewline = text.endsWith('\n');
  const body = trailingNewline ? text.slice(0, -1) : text;
  const lines = body.split('\n');
  if (lines.length <= 1) return { edits: [], nextSelections: selections };

  lines.sort((a, b) => (reverse ? b.localeCompare(a) : a.localeCompare(b)));
  const newText = lines.join('\n') + (trailingNewline ? '\n' : '');
  return {
    edits: [{ start: from, end: to, newText }],
    nextSelections: SelectionSet.single({ anchor: from, head: from + newText.length }),
  };
}

/**
 * Helix `:reflow [width]`: Hard-wrap text in selections to `width` preserving leading indent / comment prefix.
 */
export function reflowSelections(
  selections: SelectionSet,
  doc: TextDocumentModel,
  width = 80,
): EditOutcome {
  const edits: TextEdit[] = [];
  const nextRanges: HelixRange[] = [];
  let delta = 0;

  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const raw = doc.slice(from, to);
    const trailingNl = raw.endsWith('\n');
    const lines = (trailingNl ? raw.slice(0, -1) : raw).split('\n');

    // Detect shared prefix (indent + optional comment token like "// " or "# ")
    const prefixMatch = lines[0]?.match(/^([ \t]*(?:(?:\/\/|#|--|\/\*|\*)\s*)?)/);
    const prefix = prefixMatch ? prefixMatch[1] : '';
    const words = lines
      .map((l) => (prefix && l.startsWith(prefix) ? l.slice(prefix.length) : l.trim()))
      .join(' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const outLines: string[] = [];
    let current = prefix;
    for (const word of words) {
      if (current === prefix) {
        current += word;
      } else if (current.length + 1 + word.length <= width) {
        current += ' ' + word;
      } else {
        outLines.push(current);
        current = prefix + word;
      }
    }
    if (current.length > prefix.length || outLines.length === 0) {
      outLines.push(current);
    }

    const newText = outLines.join('\n') + (trailingNl ? '\n' : '');
    edits.push({ start: from, end: to, newText });

    const newFrom = from + delta;
    const newTo = newFrom + newText.length;
    delta += newText.length - (to - from);
    nextRanges.push({ anchor: newFrom, head: newTo });
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);

  return {
    edits,
    nextSelections: new SelectionSet(nextRanges, selections.primaryIndex).normalize(nextDoc),
  };
}

/**
 * Toggle line comments (`Ctrl-c`) in pure core (also supports VS Code host delegation).
 */
export function toggleLineComments(
  selections: SelectionSet,
  doc: TextDocumentModel,
  commentToken = '//',
): EditOutcome {
  const lines = new Set<number>();
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const startLine = doc.positionAt(from).line;
    const endLine = doc.positionAt(to > from ? doc.prevCharOffset(to) : to).line;
    for (let l = startLine; l <= endLine; l++) lines.add(l);
  }

  const sortedLines = [...lines].sort((a, b) => a - b);
  const nonEmptyLines = sortedLines.filter((l) => doc.lineText(l).trim().length > 0);
  const allCommented =
    nonEmptyLines.length > 0 &&
    nonEmptyLines.every((l) => doc.lineText(l).trimStart().startsWith(commentToken));

  const edits: TextEdit[] = [];
  const minIndent = nonEmptyLines.reduce((min, l) => {
    const ws = doc.firstNonWhitespaceOffset(l) - doc.lineStart(l);
    return Math.min(min, ws);
  }, Number.MAX_SAFE_INTEGER);

  for (const l of nonEmptyLines) {
    const lineStart = doc.lineStart(l);
    const text = doc.lineText(l);
    if (allCommented) {
      const idx = text.indexOf(commentToken);
      if (idx !== -1) {
        const removeLen = commentToken.length + (text[idx + commentToken.length] === ' ' ? 1 : 0);
        edits.push({ start: lineStart + idx, end: lineStart + idx + removeLen, newText: '' });
      }
    } else {
      const insertCol = minIndent === Number.MAX_SAFE_INTEGER ? 0 : minIndent;
      edits.push({ start: lineStart + insertCol, end: lineStart + insertCol, newText: commentToken + ' ' });
    }
  }

  const nextDoc = new TextDocumentModel(doc.text);
  nextDoc.applyEdits(edits);
  return { edits, nextSelections: selections.normalize(nextDoc) };
}
