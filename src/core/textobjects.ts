import { TextDocumentModel } from './document';
import { categorizeChar } from './motions';
import { rangeCursor, rangeFrom, rangeTo, SelectionSet } from './selection';
import { findEnclosingPair } from './surround';
import { HelixRange, TextObjectKind, TreeSitterBridge } from './types';

/**
 * Helix Textobject Selection Engine (`mi<obj>` inside / `ma<obj>` around).
 * Supports:
 *  - `w` word, `W` WORD, `p` paragraph
 *  - `m` closest surrounding pair, `(`, `)`, `[`, `]`, `{`, `}`, `<`, `>`, `"`, `'`, `` ` ``, arbitrary delimiters
 *  - Syntax tree objects via TreeSitterBridge (with graceful heuristic fallback):
 *    `f` function, `t` type/class, `a` argument/parameter, `c` comment, `T` test, `e` entry
 */

export function selectTextObject(
  selections: SelectionSet,
  doc: TextDocumentModel,
  objectChar: string,
  inner: boolean,
  count: number,
  context?: {
    uri?: string;
    languageId?: string;
    treeSitter?: TreeSitterBridge;
  },
): SelectionSet {
  const astMap: Record<string, TextObjectKind> = {
    f: 'function',
    t: 'class',
    a: 'parameter',
    c: 'comment',
    T: 'test',
    e: 'entry',
  };

  return selections.map((r) => {
    const cursor = rangeCursor(r, doc);
    const from = rangeFrom(r);
    const to = rangeTo(r);

    // 1. Word / WORD
    if (objectChar === 'w' || objectChar === 'W') {
      return selectWordObject(doc, cursor, objectChar === 'W', inner) ?? r;
    }

    // 2. Paragraph
    if (objectChar === 'p') {
      return selectParagraphObject(doc, cursor, inner) ?? r;
    }

    // 3. Syntax-tree AST textobjects (Tree-sitter + heuristic fallback)
    if (objectChar in astMap) {
      const kind = astMap[objectChar];
      if (context?.treeSitter && context.uri && context.languageId) {
        const node = context.treeSitter.getTextObject(
          context.uri,
          context.languageId,
          doc.text,
          cursor,
          kind,
          inner,
        );
        if (node && node.end >= node.start) {
          return { anchor: node.start, head: node.end };
        }
      }
      // Fallback heuristic if Tree-sitter grammar isn't loaded for this language
      const fallback = fallbackAstTextObject(doc, cursor, kind, inner);
      return fallback ?? r;
    }

    // 4. Surround pair / delimiter (`m` = closest pair/tag, brackets, quotes, etc.)
    const match = findEnclosingPair(doc, from, to, objectChar, count);
    if (!match) return r;

    if (inner) {
      const start = match.openOffset + match.openLength;
      const end = match.closeOffset;
      return { anchor: start, head: Math.max(start, end) };
    } else {
      return { anchor: match.openOffset, head: match.closeOffset + match.closeLength };
    }
  }, doc);
}

function selectWordObject(
  doc: TextDocumentModel,
  cursor: number,
  longWord: boolean,
  inner: boolean,
): HelixRange | null {
  if (doc.length === 0) return null;
  const pos = Math.min(cursor, doc.length - 1);
  const cat = categorizeChar(doc.charAt(pos), longWord);
  if (cat === 'newline') return null;

  let start = pos;
  while (start > 0 && categorizeChar(doc.charAt(start - 1), longWord) === cat) {
    start--;
  }
  let end = pos + 1;
  while (end < doc.length && categorizeChar(doc.charAt(end), longWord) === cat) {
    end++;
  }

  if (!inner) {
    // Around word: include trailing horizontal whitespace; if none, include leading whitespace
    const afterStart = end;
    while (end < doc.length && categorizeChar(doc.charAt(end), longWord) === 'whitespace') {
      end++;
    }
    if (end === afterStart) {
      while (start > 0 && categorizeChar(doc.charAt(start - 1), longWord) === 'whitespace') {
        start--;
      }
    }
  }

  return { anchor: start, head: end };
}

function selectParagraphObject(doc: TextDocumentModel, cursor: number, inner: boolean): HelixRange | null {
  const isBlank = (line: number) => doc.lineText(line).trim().length === 0;
  const curLine = doc.positionAt(cursor).line;
  const curBlank = isBlank(curLine);

  let startLine = curLine;
  while (startLine > 0 && isBlank(startLine - 1) === curBlank) {
    startLine--;
  }
  let endLine = curLine;
  while (endLine < doc.lineCount - 1 && isBlank(endLine + 1) === curBlank) {
    endLine++;
  }

  if (!inner && !curBlank) {
    // Include trailing blank lines (or leading blank lines if at end of file)
    const origEnd = endLine;
    while (endLine < doc.lineCount - 1 && isBlank(endLine + 1)) {
      endLine++;
    }
    if (endLine === origEnd) {
      while (startLine > 0 && isBlank(startLine - 1)) {
        startLine--;
      }
    }
  }

  return {
    anchor: doc.lineStart(startLine),
    head: doc.lineEndIncludingNewline(endLine),
  };
}

/**
 * Fallback heuristic for `f`/`t`/`a`/`c` when no Tree-sitter grammar is available.
 */
function fallbackAstTextObject(
  doc: TextDocumentModel,
  cursor: number,
  kind: TextObjectKind,
  inner: boolean,
): HelixRange | null {
  if (kind === 'parameter') {
    // Find surrounding (...) or [...] and split around commas
    const pair = findEnclosingPair(doc, cursor, cursor + 1, '(', 1)
      ?? findEnclosingPair(doc, cursor, cursor + 1, '[', 1);
    if (!pair) return null;

    let argStart = pair.openOffset + 1;
    let argEnd = pair.closeOffset;
    let depth = 0;

    // Scan for comma boundaries at depth 0
    for (let i = pair.openOffset + 1; i < pair.closeOffset; i++) {
      const ch = doc.charAt(i);
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        if (i < cursor) {
          argStart = i + 1;
        } else if (argEnd === pair.closeOffset) {
          argEnd = i;
          break;
        }
      }
    }

    if (inner) {
      while (argStart < argEnd && /\s/.test(doc.charAt(argStart))) argStart++;
      while (argEnd > argStart && /\s/.test(doc.charAt(argEnd - 1))) argEnd--;
      return { anchor: argStart, head: argEnd };
    } else {
      // Include trailing comma + space, or leading comma if last parameter
      if (argEnd < pair.closeOffset && doc.charAt(argEnd) === ',') {
        argEnd++;
        while (argEnd < pair.closeOffset && /[ \t]/.test(doc.charAt(argEnd))) argEnd++;
        while (argStart < argEnd && /\s/.test(doc.charAt(argStart))) argStart++;
      } else if (argStart > pair.openOffset + 1 && doc.charAt(argStart - 1) === ',') {
        argStart--;
      }
      return { anchor: argStart, head: argEnd };
    }
  }

  if (kind === 'comment') {
    const line = doc.positionAt(cursor).line;
    const text = doc.lineText(line);
    const trimmed = text.trimStart();
    if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('--')) {
      const prefix = trimmed.startsWith('//') ? '//' : trimmed.startsWith('#') ? '#' : '--';
      let startLine = line;
      while (startLine > 0 && doc.lineText(startLine - 1).trimStart().startsWith(prefix)) startLine--;
      let endLine = line;
      while (endLine < doc.lineCount - 1 && doc.lineText(endLine + 1).trimStart().startsWith(prefix)) endLine++;
      if (!inner) {
        return { anchor: doc.lineStart(startLine), head: doc.lineEndIncludingNewline(endLine) };
      }
      const firstLineStart = doc.lineStart(startLine);
      const markerIdx = doc.lineText(startLine).indexOf(prefix);
      let s = firstLineStart + markerIdx + prefix.length;
      if (doc.charAt(s) === ' ') s++;
      return { anchor: s, head: doc.lineEnd(endLine) };
    }
    return null;
  }

  if (kind === 'function' || kind === 'class') {
    // Brace-based block heuristic
    const brace = findEnclosingPair(doc, cursor, cursor + 1, '{', 1);
    if (!brace) return null;
    if (inner) {
      let s = brace.openOffset + 1;
      let e = brace.closeOffset;
      if (doc.charAt(s) === '\n') s++;
      while (e > s && (doc.charAt(e - 1) === ' ' || doc.charAt(e - 1) === '\t')) e--;
      return { anchor: s, head: e };
    }
    const headerLine = doc.positionAt(brace.openOffset).line;
    return { anchor: doc.lineStart(headerLine), head: brace.closeOffset + 1 };
  }

  return null;
}
