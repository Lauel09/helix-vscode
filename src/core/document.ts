import { Position, TextEdit } from './types';

/**
 * Lightweight, fast text document model operating on plain strings with cached line starts.
 * Used across all pure core modules (motions, search, surround, edits, textobjects).
 */
export class TextDocumentModel {
  private _text: string;
  private _lineStarts: number[];

  constructor(text: string) {
    this._text = text;
    this._lineStarts = computeLineStarts(text);
  }

  get text(): string {
    return this._text;
  }

  get length(): number {
    return this._text.length;
  }

  get lineCount(): number {
    return this._lineStarts.length;
  }

  setText(text: string): void {
    if (text !== this._text) {
      this._text = text;
      this._lineStarts = computeLineStarts(text);
    }
  }

  charAt(offset: number): string {
    if (offset < 0 || offset >= this._text.length) return '';
    return this._text[offset];
  }

  slice(start: number, end: number): string {
    const s = Math.max(0, Math.min(start, this._text.length));
    const e = Math.max(s, Math.min(end, this._text.length));
    return this._text.slice(s, e);
  }

  lineStart(line: number): number {
    const clamped = Math.max(0, Math.min(line, this._lineStarts.length - 1));
    return this._lineStarts[clamped];
  }

  /** Offset of the line's newline character (or EOF on the last line) — excludes \r\n / \n */
  lineEnd(line: number): number {
    const clamped = Math.max(0, Math.min(line, this._lineStarts.length - 1));
    if (clamped === this._lineStarts.length - 1) {
      return this._text.length;
    }
    let end = this._lineStarts[clamped + 1] - 1;
    if (end > this._lineStarts[clamped] && this._text[end - 1] === '\r') {
      end--;
    }
    return end;
  }

  /** Offset immediately after the line's newline (or EOF on the last line) */
  lineEndIncludingNewline(line: number): number {
    const clamped = Math.max(0, Math.min(line, this._lineStarts.length - 1));
    if (clamped === this._lineStarts.length - 1) {
      return this._text.length;
    }
    return this._lineStarts[clamped + 1];
  }

  lineText(line: number): string {
    return this._text.slice(this.lineStart(line), this.lineEnd(line));
  }

  firstNonWhitespaceOffset(line: number): number {
    const start = this.lineStart(line);
    const end = this.lineEnd(line);
    let i = start;
    while (i < end && (this._text[i] === ' ' || this._text[i] === '\t')) {
      i++;
    }
    return i;
  }

  offsetAt(pos: Position): number {
    const line = Math.max(0, Math.min(pos.line, this._lineStarts.length - 1));
    const start = this._lineStarts[line];
    const maxEnd = this.lineEndIncludingNewline(line);
    return Math.max(start, Math.min(start + pos.character, maxEnd));
  }

  positionAt(offset: number): Position {
    const clamped = Math.max(0, Math.min(offset, this._text.length));
    let lo = 0;
    let hi = this._lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this._lineStarts[mid] <= clamped) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return {
      line: lo,
      character: clamped - this._lineStarts[lo],
    };
  }

  /**
   * Apply a batch of non-overlapping TextEdits to this document model and return the new text.
   */
  applyEdits(edits: TextEdit[]): string {
    if (edits.length === 0) return this._text;
    const text = this._text;
    const len = text.length;
    if (edits.length === 1) {
      const edit = edits[0];
      const s = Math.max(0, Math.min(edit.start, len));
      const e = Math.max(s, Math.min(edit.end, len));
      const next = text.slice(0, s) + edit.newText + text.slice(e);
      this.setText(next);
      return next;
    }
    // Sort ascending by start offset and assemble in a single O(N) pass
    const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
    const chunks: string[] = [];
    let cursor = 0;
    for (let i = 0; i < sorted.length; i++) {
      const edit = sorted[i];
      const s = Math.max(cursor, Math.min(edit.start, len));
      const e = Math.max(s, Math.min(edit.end, len));
      if (s > cursor) {
        chunks.push(text.slice(cursor, s));
      }
      if (edit.newText.length > 0) {
        chunks.push(edit.newText);
      }
      cursor = e;
    }
    if (cursor < len) {
      chunks.push(text.slice(cursor));
    }
    const next = chunks.join('');
    this.setText(next);
    return next;
  }

  /** Step forward by 1 character (treating \r\n as a single newline step) */
  nextCharOffset(offset: number): number {
    if (offset >= this._text.length) return this._text.length;
    if (this._text[offset] === '\r' && this._text[offset + 1] === '\n') {
      return offset + 2;
    }
    return offset + 1;
  }

  /** Step backward by 1 character (treating \r\n as a single newline step) */
  prevCharOffset(offset: number): number {
    if (offset <= 0) return 0;
    if (offset >= 2 && this._text[offset - 2] === '\r' && this._text[offset - 1] === '\n') {
      return offset - 2;
    }
    return offset - 1;
  }
}

function computeLineStarts(text: string): number[] {
  const starts: number[] = [0];
  let idx = text.indexOf('\n');
  while (idx !== -1) {
    const next = idx + 1;
    starts.push(next);
    idx = text.indexOf('\n', next);
  }
  return starts;
}
