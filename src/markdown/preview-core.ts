export type PreviewMode = 'normal' | 'select';
export type PreviewPrefix = 'g' | 'z' | null;

export interface PreviewMatch {
  start: number;
  end: number;
}

export interface PreviewState {
  mode: PreviewMode;
  anchor: number;
  head: number;
  count: string;
  prefix: PreviewPrefix;
  searchQuery: string;
  searchDirection: 1 | -1;
  matches: PreviewMatch[];
  activeMatchIndex: number;
}

export type PreviewAction =
  | { type: 'noop' }
  | { type: 'passthrough' }
  | { type: 'set_selection'; anchor: number; head: number; scroll?: boolean }
  | { type: 'vertical'; delta: number; extend: boolean }
  | { type: 'line_edge'; edge: 'start' | 'first_non_ws' | 'end'; extend: boolean }
  | { type: 'doc_edge'; edge: 'start' | 'end'; count?: number; extend: boolean }
  | { type: 'scroll_page'; factor: number; extend: boolean }
  | { type: 'view_align'; align: 'center' | 'top' | 'bottom' }
  | { type: 'select_line'; count: number; extend: boolean }
  | { type: 'select_all' }
  | { type: 'collapse' }
  | { type: 'yank' }
  | { type: 'open_search'; direction: 1 | -1 }
  | { type: 'search_step'; direction: 1 | -1; count: number }
  | { type: 'search_word' }
  | { type: 'clear_search_or_mode' };

export function createInitialPreviewState(): PreviewState {
  return {
    mode: 'normal',
    anchor: 0,
    head: 0,
    count: '',
    prefix: null,
    searchQuery: '',
    searchDirection: 1,
    matches: [],
    activeMatchIndex: -1,
  };
}

function charClass(ch: string, bigWord: boolean): number {
  if (!ch) return 0;
  if (ch === '\n' || ch === '\r') return 1;
  if (/\s/.test(ch)) return 2;
  if (bigWord) return 3;
  if (/[\p{L}\p{N}_]/u.test(ch)) return 3;
  return 4;
}

export function clampOffset(offset: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(offset, length));
}

/**
 * Move forward to the start of the next word/WORD (Helix `w` / `W`).
 */
export function moveWordForward(
  text: string,
  offset: number,
  bigWord: boolean,
  count = 1,
): number {
  const len = text.length;
  if (len === 0) return 0;
  let pos = clampOffset(offset, len - 1);

  for (let i = 0; i < Math.max(1, count); i++) {
    if (pos >= len - 1) {
      pos = len - 1;
      break;
    }
    const startCls = charClass(text[pos], bigWord);
    // Advance past current word/punctuation class
    if (startCls >= 3) {
      while (pos < len && charClass(text[pos], bigWord) === startCls) pos++;
    } else if (startCls === 1) {
      pos++;
    }
    // Skip horizontal whitespace (and newlines if still on whitespace)
    while (pos < len && charClass(text[pos], bigWord) <= 2) pos++;
    if (pos >= len) {
      pos = len - 1;
      break;
    }
  }
  return pos;
}

/**
 * Move forward to the end of the current/next word/WORD (Helix `e` / `E`).
 */
export function moveWordEnd(
  text: string,
  offset: number,
  bigWord: boolean,
  count = 1,
): number {
  const len = text.length;
  if (len === 0) return 0;
  let pos = clampOffset(offset, len - 1);

  for (let i = 0; i < Math.max(1, count); i++) {
    if (pos >= len - 1) {
      pos = len - 1;
      break;
    }
    pos++;
    while (pos < len && charClass(text[pos], bigWord) <= 2) pos++;
    if (pos >= len) {
      pos = len - 1;
      break;
    }
    const cls = charClass(text[pos], bigWord);
    while (pos + 1 < len && charClass(text[pos + 1], bigWord) === cls) pos++;
  }
  return pos;
}

/**
 * Move backward to the start of the previous word/WORD (Helix `b` / `B`).
 */
export function moveWordBackward(
  text: string,
  offset: number,
  bigWord: boolean,
  count = 1,
): number {
  const len = text.length;
  if (len === 0) return 0;
  let pos = clampOffset(offset, len - 1);

  for (let i = 0; i < Math.max(1, count); i++) {
    if (pos <= 0) {
      pos = 0;
      break;
    }
    pos--;
    while (pos > 0 && charClass(text[pos], bigWord) <= 2) pos--;
    const cls = charClass(text[pos], bigWord);
    while (pos > 0 && charClass(text[pos - 1], bigWord) === cls) pos--;
  }
  return pos;
}

/**
 * Return the word boundaries `[start, end)` around `offset`.
 */
export function wordRangeAt(text: string, offset: number): { start: number; end: number } | null {
  const len = text.length;
  if (len === 0) return null;
  let pos = clampOffset(offset, len - 1);
  if (charClass(text[pos], false) <= 2 && pos > 0 && charClass(text[pos - 1], false) >= 3) {
    pos--;
  }
  const cls = charClass(text[pos], false);
  if (cls <= 2) return null;
  let start = pos;
  let end = pos + 1;
  while (start > 0 && charClass(text[start - 1], false) === cls) start--;
  while (end < len && charClass(text[end], false) === cls) end++;
  return { start, end };
}

/**
 * Compile smart-case regex with safe literal fallback when pattern is incomplete/invalid regex.
 */
export function compilePreviewRegex(query: string, smartCase = true): RegExp | null {
  if (!query) return null;
  const hasUpper = /[A-Z]/.test(query);
  const flags = smartCase && !hasUpper ? 'giu' : 'gu';
  try {
    return new RegExp(query, flags);
  } catch {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return new RegExp(escaped, flags);
    } catch {
      return null;
    }
  }
}

export function findPreviewMatches(text: string, query: string, smartCase = true): PreviewMatch[] {
  const re = compilePreviewRegex(query, smartCase);
  if (!re) return [];
  const results: PreviewMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (end > start) {
      results.push({ start, end });
    } else {
      re.lastIndex = start + 1;
    }
    if (results.length >= 5000) break;
  }
  return results;
}

export function pickNextMatchIndex(
  matches: readonly PreviewMatch[],
  fromOffset: number,
  direction: 1 | -1,
  currentIndex: number,
  steps = 1,
): number {
  const n = matches.length;
  if (n === 0) return -1;

  if (currentIndex >= 0 && currentIndex < n) {
    return (((currentIndex + direction * steps) % n) + n) % n;
  }

  let idx = -1;
  if (direction === 1) {
    idx = matches.findIndex((m) => m.start >= fromOffset);
    if (idx === -1) idx = 0;
  } else {
    for (let i = n - 1; i >= 0; i--) {
      if (matches[i].start <= fromOffset) {
        idx = i;
        break;
      }
    }
    if (idx === -1) idx = n - 1;
  }
  if (steps > 1) {
    idx = (((idx + direction * (steps - 1)) % n) + n) % n;
  }
  return idx;
}

/**
 * Pure Helix Preview key dispatcher.
 * Mutates `state` (mode, count, prefix) and returns the concrete PreviewAction to execute.
 */
export function handlePreviewKey(
  state: PreviewState,
  text: string,
  key: string,
  mods: { ctrl?: boolean; alt?: boolean; meta?: boolean } = {},
): PreviewAction {
  // Never intercept Cmd/Meta or Alt browser/VS Code shortcuts
  if (mods.meta || mods.alt) {
    return { type: 'passthrough' };
  }

  // Ctrl combinations
  if (mods.ctrl) {
    const lower = key.toLowerCase();
    const extend = state.mode === 'select';
    if (lower === 'w') {
      // Let VS Code handle Helix Ctrl-w window menu
      state.count = '';
      state.prefix = null;
      return { type: 'passthrough' };
    }
    if (lower === 'd') {
      const count = consumeCount(state);
      return { type: 'scroll_page', factor: 0.5 * count, extend };
    }
    if (lower === 'u') {
      const count = consumeCount(state);
      return { type: 'scroll_page', factor: -0.5 * count, extend };
    }
    if (lower === 'f') {
      const count = consumeCount(state);
      return { type: 'scroll_page', factor: 0.9 * count, extend };
    }
    if (lower === 'b') {
      const count = consumeCount(state);
      return { type: 'scroll_page', factor: -0.9 * count, extend };
    }
    if (lower === '[' || key === 'Escape') {
      state.count = '';
      state.prefix = null;
      state.mode = 'normal';
      return { type: 'clear_search_or_mode' };
    }
    return { type: 'passthrough' };
  }

  // Let VS Code workbench handle tab navigation & Space menu when no prefix is active
  if (state.prefix === null && (key === 'H' || key === 'L' || key === ' ')) {
    state.count = '';
    return { type: 'passthrough' };
  }

  if (key === 'Escape') {
    state.count = '';
    state.prefix = null;
    state.mode = 'normal';
    return { type: 'clear_search_or_mode' };
  }

  // Prefix dispatch: g / z
  if (state.prefix === 'g') {
    state.prefix = null;
    const rawCount = state.count;
    const count = rawCount ? parseInt(rawCount, 10) : undefined;
    state.count = '';
    const extend = state.mode === 'select';
    switch (key) {
      case 'g':
        return { type: 'doc_edge', edge: 'start', count, extend };
      case 'e':
        return { type: 'doc_edge', edge: 'end', extend };
      case 'h':
        return { type: 'line_edge', edge: 'start', extend };
      case 's':
        return { type: 'line_edge', edge: 'first_non_ws', extend };
      case 'l':
        return { type: 'line_edge', edge: 'end', extend };
      default:
        return { type: 'noop' };
    }
  }

  if (state.prefix === 'z') {
    state.prefix = null;
    state.count = '';
    switch (key) {
      case 'z':
      case 'c':
        return { type: 'view_align', align: 'center' };
      case 't':
        return { type: 'view_align', align: 'top' };
      case 'b':
        return { type: 'view_align', align: 'bottom' };
      case 'j':
        return { type: 'scroll_page', factor: 0.12, extend: false };
      case 'k':
        return { type: 'scroll_page', factor: -0.12, extend: false };
      default:
        return { type: 'noop' };
    }
  }

  // Numeric count prefix (0 only extends an existing count)
  if (key >= '1' && key <= '9') {
    state.count += key;
    return { type: 'noop' };
  }
  if (key === '0' && state.count.length > 0) {
    state.count += '0';
    return { type: 'noop' };
  }

  const extend = state.mode === 'select';
  const len = text.length;

  switch (key) {
    case 'g':
      state.prefix = 'g';
      return { type: 'noop' };
    case 'z':
      state.prefix = 'z';
      return { type: 'noop' };
    case 'v':
      state.count = '';
      state.mode = state.mode === 'select' ? 'normal' : 'select';
      return { type: 'set_selection', anchor: state.anchor, head: state.head, scroll: false };
    case ';':
      state.count = '';
      state.mode = 'normal';
      state.anchor = state.head;
      return { type: 'collapse' };
    case 'h':
    case 'ArrowLeft': {
      const count = consumeCount(state);
      const next = clampOffset(state.head - count, Math.max(0, len - 1));
      state.head = next;
      if (!extend) state.anchor = next;
      return { type: 'set_selection', anchor: state.anchor, head: state.head, scroll: true };
    }
    case 'l':
    case 'ArrowRight': {
      const count = consumeCount(state);
      const next = clampOffset(state.head + count, Math.max(0, len - 1));
      state.head = next;
      if (!extend) state.anchor = next;
      return { type: 'set_selection', anchor: state.anchor, head: state.head, scroll: true };
    }
    case 'j':
    case 'ArrowDown': {
      const count = consumeCount(state);
      return { type: 'vertical', delta: count, extend };
    }
    case 'k':
    case 'ArrowUp': {
      const count = consumeCount(state);
      return { type: 'vertical', delta: -count, extend };
    }
    case 'w':
    case 'W': {
      const count = consumeCount(state);
      const big = key === 'W';
      const next = moveWordForward(text, state.head, big, count);
      if (!extend) state.anchor = state.head;
      state.head = next;
      return { type: 'set_selection', anchor: state.anchor, head: state.head, scroll: true };
    }
    case 'e':
    case 'E': {
      const count = consumeCount(state);
      const big = key === 'E';
      const next = moveWordEnd(text, state.head, big, count);
      if (!extend) state.anchor = state.head;
      state.head = next;
      return { type: 'set_selection', anchor: state.anchor, head: state.head, scroll: true };
    }
    case 'b':
    case 'B': {
      const count = consumeCount(state);
      const big = key === 'B';
      const next = moveWordBackward(text, state.head, big, count);
      if (!extend) state.anchor = state.head;
      state.head = next;
      return { type: 'set_selection', anchor: state.anchor, head: state.head, scroll: true };
    }
    case 'G': {
      const raw = state.count;
      state.count = '';
      const lineNum = raw ? parseInt(raw, 10) : undefined;
      return {
        type: 'doc_edge',
        edge: lineNum !== undefined ? 'start' : 'end',
        count: lineNum,
        extend,
      };
    }
    case '0':
    case 'Home':
      state.count = '';
      return { type: 'line_edge', edge: 'start', extend };
    case 'I':
    case '^':
      state.count = '';
      return { type: 'line_edge', edge: 'first_non_ws', extend };
    case 'A':
    case '$':
    case 'End':
      state.count = '';
      return { type: 'line_edge', edge: 'end', extend };
    case 'PageDown': {
      const count = consumeCount(state);
      return { type: 'scroll_page', factor: 0.9 * count, extend };
    }
    case 'PageUp': {
      const count = consumeCount(state);
      return { type: 'scroll_page', factor: -0.9 * count, extend };
    }
    case 'x': {
      const count = consumeCount(state);
      return { type: 'select_line', count, extend: extend || state.anchor !== state.head };
    }
    case '%':
      state.count = '';
      state.anchor = 0;
      state.head = len;
      return { type: 'select_all' };
    case 'y':
      state.count = '';
      return { type: 'yank' };
    case '/':
      state.count = '';
      return { type: 'open_search', direction: 1 };
    case '?':
      state.count = '';
      return { type: 'open_search', direction: -1 };
    case 'n': {
      const count = consumeCount(state);
      return { type: 'search_step', direction: state.searchDirection, count };
    }
    case 'N': {
      const count = consumeCount(state);
      const dir = (state.searchDirection === 1 ? -1 : 1) as 1 | -1;
      return { type: 'search_step', direction: dir, count };
    }
    case '*':
      state.count = '';
      return { type: 'search_word' };
    default:
      state.count = '';
      return { type: 'passthrough' };
  }
}

function consumeCount(state: PreviewState): number {
  const n = state.count ? Math.max(1, parseInt(state.count, 10)) : 1;
  state.count = '';
  return n;
}
