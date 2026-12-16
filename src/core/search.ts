import { TextDocumentModel } from './document';
import { rangeFrom, rangeTo, SelectionSet } from './selection';
import { HelixRange, SearchMatch } from './types';

/**
 * Regex search & multi-selection filtering engine matching Helix:
 * `/`, `?`, `n`, `N`, `*`, `Alt-*`, `s`, `S`, `Alt-s`, `K`, `Alt-K`.
 */

export function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compileHelixRegex(pattern: string, smartCase = true): RegExp | null {
  if (!pattern) return null;
  let flags = 'gm';
  let source = pattern;

  // Support inline Helix/Rust regex flags (?i) and (?-i) at start
  if (source.startsWith('(?i)')) {
    flags += 'i';
    source = source.slice(4);
  } else if (source.startsWith('(?-i)')) {
    source = source.slice(5);
  } else if (smartCase && !/[A-Z]/.test(source)) {
    flags += 'i';
  }

  try {
    return new RegExp(source, flags);
  } catch {
    return null;
  }
}

let lastWholeDocCache: {
  text: string;
  pattern: string;
  smartCase: boolean;
  matches: SearchMatch[];
} | null = null;

export function findAllMatches(
  doc: TextDocumentModel,
  pattern: string,
  smartCase = true,
  bounds?: { start: number; end: number },
): SearchMatch[] {
  if (!bounds && lastWholeDocCache && lastWholeDocCache.text === doc.text && lastWholeDocCache.pattern === pattern && lastWholeDocCache.smartCase === smartCase) {
    return lastWholeDocCache.matches;
  }

  const regex = compileHelixRegex(pattern, smartCase);
  if (!regex) return [];

  const text = bounds ? doc.slice(bounds.start, bounds.end) : doc.text;
  const baseOffset = bounds ? bounds.start : 0;
  const matches: SearchMatch[] = [];

  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const start = baseOffset + m.index;
    const end = start + m[0].length;
    matches.push({ start, end });
    if (m[0].length === 0) {
      regex.lastIndex++;
      if (regex.lastIndex > text.length) break;
    }
  }

  if (!bounds) {
    lastWholeDocCache = { text: doc.text, pattern, smartCase, matches };
  }
  return matches;
}

/**
 * Jump to next or previous search match (`n` / `N`).
 * In Select mode (`extend = true`), adds/extends selection or jumps preserving anchor.
 */
export function searchNextOrPrev(
  selections: SelectionSet,
  doc: TextDocumentModel,
  pattern: string,
  direction: 'next' | 'prev',
  count: number,
  options: { smartCase: boolean; wrapAround: boolean; extend: boolean },
): { selections: SelectionSet; wrapped: boolean; found: boolean; total: number; index: number } {
  const matches = findAllMatches(doc, pattern, options.smartCase);
  if (matches.length === 0) {
    return { selections, wrapped: false, found: false, total: 0, index: -1 };
  }

  const primary = selections.primary;
  const pFrom = rangeFrom(primary);
  const pTo = rangeTo(primary);

  let idx = -1;
  let wrapped = false;

  if (direction === 'next') {
    // Binary search for first match with start > pFrom, then check (start >= pTo || end > pTo)
    let lo = 0;
    let hi = matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (matches[mid].start <= pFrom) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    for (let i = lo; i < matches.length; i++) {
      const m = matches[i];
      if (m.start >= pTo || m.end > pTo) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      if (!options.wrapAround) {
        return { selections, wrapped: false, found: false, total: matches.length, index: -1 };
      }
      idx = 0;
      wrapped = true;
    }
    if (count > 1) {
      idx = (idx + count - 1) % matches.length;
    }
  } else {
    // Binary search for last match with start < pFrom
    let lo = 0;
    let hi = matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (matches[mid].start < pFrom) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    idx = lo - 1;
    if (idx < 0) {
      if (!options.wrapAround) {
        return { selections, wrapped: false, found: false, total: matches.length, index: -1 };
      }
      idx = matches.length - 1;
      wrapped = true;
    }
    if (count > 1) {
      idx = ((idx - (count - 1)) % matches.length + matches.length) % matches.length;
    }
  }

  const match = matches[idx];
  const matchRange: HelixRange =
    match.end > match.start
      ? { anchor: match.start, head: match.end }
      : { anchor: match.start, head: doc.nextCharOffset(match.start) };

  if (options.extend) {
    // In Select mode, `n`/`N` adds the match as a new selection (Helix behavior!)
    const nextRanges = [...selections.ranges, matchRange];
    const nextSet = new SelectionSet(nextRanges, nextRanges.length - 1).normalize(doc);
    return { selections: nextSet, wrapped, found: true, total: matches.length, index: idx };
  }

  return {
    selections: SelectionSet.single(matchRange),
    wrapped,
    found: true,
    total: matches.length,
    index: idx,
  };
}

/**
 * Build search pattern from primary selection (`*` with word boundaries, `Alt-*` raw).
 */
export function buildSelectionSearchPattern(
  selections: SelectionSet,
  doc: TextDocumentModel,
  withWordBoundaries: boolean,
): string {
  const primary = selections.primary;
  const text = doc.slice(rangeFrom(primary), rangeTo(primary));
  if (!text) return '';
  const escaped = escapeRegex(text);
  if (!withWordBoundaries) return escaped;

  const startsWord = /^\w/.test(text);
  const endsWord = /\w$/.test(text);
  return `${startsWord ? '\\b' : ''}${escaped}${endsWord ? '\\b' : ''}`;
}

/**
 * Helix `s` (`select_regex`): Select all regex matches inside existing selections.
 */
export function selectRegexInSelections(
  selections: SelectionSet,
  doc: TextDocumentModel,
  pattern: string,
  smartCase = true,
): SelectionSet | null {
  const ranges: HelixRange[] = [];
  for (const r of selections.ranges) {
    const matches = findAllMatches(doc, pattern, smartCase, {
      start: rangeFrom(r),
      end: rangeTo(r),
    });
    for (const m of matches) {
      if (m.end > m.start) {
        ranges.push({ anchor: m.start, head: m.end });
      }
    }
  }
  if (ranges.length === 0) return null;
  return new SelectionSet(ranges, 0).normalize(doc);
}

/**
 * Helix `S` (`split_selection`): Split each selection on regex matches.
 */
export function splitSelectionsOnRegex(
  selections: SelectionSet,
  doc: TextDocumentModel,
  pattern: string,
  smartCase = true,
): SelectionSet {
  const ranges: HelixRange[] = [];
  for (const r of selections.ranges) {
    const from = rangeFrom(r);
    const to = rangeTo(r);
    const matches = findAllMatches(doc, pattern, smartCase, { start: from, end: to });
    if (matches.length === 0) {
      ranges.push(r);
      continue;
    }
    let pos = from;
    for (const m of matches) {
      if (m.start > pos) {
        ranges.push({ anchor: pos, head: m.start });
      }
      pos = m.end;
    }
    if (pos < to) {
      ranges.push({ anchor: pos, head: to });
    }
  }
  if (ranges.length === 0) return selections;
  return new SelectionSet(ranges, 0).normalize(doc);
}

/**
 * Helix `Alt-s` (`split_selection_on_newline`): Split each selection into per-line selections.
 */
export function splitSelectionsOnNewline(selections: SelectionSet, doc: TextDocumentModel): SelectionSet {
  return splitSelectionsOnRegex(selections, doc, '\\r?\\n', false);
}

/**
 * Helix `K` (`keep_selections`) / `Alt-K` (`remove_selections`):
 * Keep or remove selections matching regex.
 */
export function filterSelectionsByRegex(
  selections: SelectionSet,
  doc: TextDocumentModel,
  pattern: string,
  keepMatching: boolean,
  smartCase = true,
): SelectionSet | null {
  const regex = compileHelixRegex(pattern, smartCase);
  if (!regex) return null;

  const kept: HelixRange[] = [];
  for (const r of selections.ranges) {
    const text = doc.slice(rangeFrom(r), rangeTo(r));
    regex.lastIndex = 0;
    const matches = regex.test(text);
    if (matches === keepMatching) {
      kept.push(r);
    }
  }
  if (kept.length === 0) return null;
  return new SelectionSet(kept, 0).normalize(doc);
}
