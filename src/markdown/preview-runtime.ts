/// <reference lib="dom" />
import {
  clampOffset,
  createInitialPreviewState,
  findPreviewMatches,
  handlePreviewKey,
  pickNextMatchIndex,
  PreviewState,
  wordRangeAt,
} from './preview-core';

interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

interface TextIndex {
  text: string;
  segments: TextSegment[];
}

declare global {
  interface Window {
    __helixPreviewInitialized?: boolean;
  }
}

function initHelixMarkdownPreview(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__helixPreviewInitialized) return;
  window.__helixPreviewInitialized = true;

  const state: PreviewState = createInitialPreviewState();
  let indexDirty = true;
  let cachedIndex: TextIndex = { text: '', segments: [] };
  let stickyX: number | null = null;
  let toastText = '';
  let toastTimer: number | undefined;
  let searchOpen = false;
  let searchPreState: { anchor: number; head: number } | null = null;

  // === Overlay UI (HUD, Caret, Search Bar) ===
  const uiRoot = document.createElement('div');
  uiRoot.id = 'helix-preview-ui';
  uiRoot.setAttribute('data-helix-ui', 'true');

  const caretEl = document.createElement('div');
  caretEl.id = 'helix-preview-caret';
  caretEl.setAttribute('aria-hidden', 'true');

  const hudEl = document.createElement('div');
  hudEl.id = 'helix-preview-hud';
  hudEl.setAttribute('aria-hidden', 'true');

  const searchBarEl = document.createElement('div');
  searchBarEl.id = 'helix-preview-search';
  searchBarEl.hidden = true;

  const searchPrefixEl = document.createElement('span');
  searchPrefixEl.className = 'helix-preview-search-prefix';
  searchPrefixEl.textContent = '/';

  const searchInputEl = document.createElement('input');
  searchInputEl.className = 'helix-preview-search-input';
  searchInputEl.type = 'text';
  searchInputEl.autocomplete = 'off';
  searchInputEl.spellcheck = false;
  searchInputEl.placeholder = 'search...';

  const searchCountEl = document.createElement('span');
  searchCountEl.className = 'helix-preview-search-count';

  searchBarEl.append(searchPrefixEl, searchInputEl, searchCountEl);
  uiRoot.append(caretEl, hudEl, searchBarEl);

  const ensureMounted = () => {
    if (document.body) {
      if (document.body.tabIndex < 0 && !document.body.hasAttribute('tabindex')) {
        document.body.tabIndex = -1;
      }
      if (!uiRoot.isConnected) {
        document.body.appendChild(uiRoot);
      }
    }
  };
  ensureMounted();

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (uiRoot.contains(m.target)) continue;
      indexDirty = true;
      ensureMounted();
      break;
    }
  });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  // === Flat Text <-> DOM Segment Indexing ===
  function getIndex(): TextIndex {
    if (!indexDirty) return cachedIndex;
    indexDirty = false;
    const segments: TextSegment[] = [];
    const chunks: string[] = [];
    let offset = 0;

    if (document.body) {
      // Cache per-parent visibility / UI / whiteSpace checks to avoid redundant layout & style queries
      const parentVisibleCache = new Map<Element, boolean>();
      const parentPreCache = new Map<Element, boolean>();
      const isParentEligible = (parent: Element): boolean => {
        const cached = parentVisibleCache.get(parent);
        if (cached !== undefined) return cached;
        const tag = parent.tagName;
        if (
          tag === 'SCRIPT' ||
          tag === 'STYLE' ||
          tag === 'NOSCRIPT' ||
          tag === 'TEMPLATE' ||
          parent.closest('[data-helix-ui="true"]')
        ) {
          parentVisibleCache.set(parent, false);
          return false;
        }
        const rect = parent.getBoundingClientRect();
        const visible = !(rect.width === 0 && rect.height === 0);
        parentVisibleCache.set(parent, visible);
        return visible;
      };
      const isParentPre = (parent: Element): boolean => {
        const cached = parentPreCache.get(parent);
        if (cached !== undefined) return cached;
        const isPre = window.getComputedStyle(parent).whiteSpace.startsWith('pre');
        parentPreCache.set(parent, isPre);
        return isPre;
      };

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const val = node.nodeValue;
          if (!val || val.length === 0) return NodeFilter.FILTER_REJECT;
          if (!isParentEligible(parent)) return NodeFilter.FILTER_REJECT;
          // Ignore pure formatting indentation text nodes between block elements
          if (/^\s+$/.test(val) && !isParentPre(parent)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });

      let lastBlock: Element | null = null;
      let node: Node | null;
      while ((node = walker.nextNode()) !== null) {
        const textNode = node as Text;
        const val = textNode.nodeValue ?? '';
        const block = findEnclosingBlock(textNode.parentElement);
        if (lastBlock && block !== lastBlock && chunks.length > 0) {
          // Insert virtual newline separator between block elements
          chunks.push('\n');
          offset += 1;
        }
        lastBlock = block;
        const start = offset;
        chunks.push(val);
        offset += val.length;
        segments.push({ node: textNode, start, end: offset });
      }
    }

    cachedIndex = { text: chunks.join(''), segments };
    state.anchor = clampOffset(state.anchor, cachedIndex.text.length);
    state.head = clampOffset(state.head, cachedIndex.text.length);
    return cachedIndex;
  }

  function findEnclosingBlock(el: Element | null): Element | null {
    let cur = el;
    while (cur && cur !== document.body) {
      const display = window.getComputedStyle(cur).display;
      if (
        display === 'block' ||
        display === 'list-item' ||
        display === 'table-row' ||
        display === 'table-cell' ||
        display === 'flex' ||
        display === 'grid'
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return document.body;
  }

  function offsetToDomPoint(index: TextIndex, offset: number): { node: Text; offset: number } | null {
    const segs = index.segments;
    if (segs.length === 0) return null;
    const clamped = clampOffset(offset, index.text.length);
    // Binary search for segment containing clamped offset
    let lo = 0;
    let hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = segs[mid];
      if (clamped < seg.start) {
        hi = mid - 1;
      } else if (clamped > seg.end) {
        lo = mid + 1;
      } else {
        return { node: seg.node, offset: Math.min(clamped - seg.start, seg.node.length) };
      }
    }
    // Offset fell on a virtual '\n' between segments -> snap to nearest segment
    const nearest = segs[Math.min(lo, segs.length - 1)];
    return { node: nearest.node, offset: 0 };
  }

  function domPointToOffset(index: TextIndex, node: Node, domOffset: number): number | null {
    for (const seg of index.segments) {
      if (seg.node === node) {
        return clampOffset(seg.start + domOffset, index.text.length);
      }
    }
    return null;
  }

  function getCharRect(index: TextIndex, offset: number): DOMRect | null {
    const len = index.text.length;
    if (len === 0) return null;
    const clamped = clampOffset(offset, Math.max(0, len - 1));
    const startPt = offsetToDomPoint(index, clamped);
    if (!startPt) return null;

    const range = document.createRange();
    if (startPt.offset < startPt.node.length) {
      range.setStart(startPt.node, startPt.offset);
      range.setEnd(startPt.node, startPt.offset + 1);
    } else if (startPt.node.length > 0) {
      range.setStart(startPt.node, startPt.node.length - 1);
      range.setEnd(startPt.node, startPt.node.length);
    } else {
      range.setStart(startPt.node, 0);
      range.setEnd(startPt.node, 0);
    }
    const rects = range.getClientRects();
    const r = rects[0] ?? range.getBoundingClientRect();
    if (!r || (r.width === 0 && r.height === 0)) return null;
    return r;
  }

  // === Rendering: Caret, Selection, Search Highlights, HUD ===
  function renderSelection(scrollIntoView: boolean): void {
    ensureMounted();
    const index = getIndex();
    // Never mutate window.getSelection() while the search input is open —
    // modifying document selection in Chromium steals focus from <input>!
    if (!searchOpen) {
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        if (state.anchor !== state.head && index.segments.length > 0) {
          const from = Math.min(state.anchor, state.head);
          const to = Math.max(state.anchor, state.head);
          const p1 = offsetToDomPoint(index, from);
          const p2 = offsetToDomPoint(index, to);
          if (p1 && p2) {
            const r = document.createRange();
            r.setStart(p1.node, p1.offset);
            r.setEnd(p2.node, p2.offset);
            sel.addRange(r);
          }
        }
      }
    }

    const rect = getCharRect(index, state.head);
    if (rect) {
      caretEl.style.display = 'block';
      caretEl.style.left = `${rect.left + window.scrollX}px`;
      caretEl.style.top = `${rect.top + window.scrollY}px`;
      caretEl.style.width = `${Math.max(7, rect.width)}px`;
      caretEl.style.height = `${Math.max(14, rect.height)}px`;
      caretEl.classList.toggle('helix-preview-caret-select', state.mode === 'select');

      if (scrollIntoView) {
        const margin = 64;
        if (rect.top < margin) {
          window.scrollBy({ top: rect.top - margin, behavior: 'auto' });
        } else if (rect.bottom > window.innerHeight - margin) {
          window.scrollBy({ top: rect.bottom - (window.innerHeight - margin), behavior: 'auto' });
        }
      }
    } else {
      caretEl.style.display = 'none';
    }

    renderHud();
  }

  function renderSearchHighlights(): void {
    const cssAny = globalThis.CSS as unknown as {
      highlights?: Map<string, unknown>;
    };
    const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    if (!cssAny?.highlights || !HighlightCtor) return;

    cssAny.highlights.delete('helix-search-match');
    cssAny.highlights.delete('helix-search-active');

    if (state.matches.length === 0) return;
    const index = getIndex();
    const otherRanges: Range[] = [];
    const activeRanges: Range[] = [];

    for (let i = 0; i < state.matches.length; i++) {
      const m = state.matches[i];
      const p1 = offsetToDomPoint(index, m.start);
      const p2 = offsetToDomPoint(index, m.end);
      if (!p1 || !p2) continue;
      const r = document.createRange();
      try {
        r.setStart(p1.node, p1.offset);
        r.setEnd(p2.node, p2.offset);
        if (i === state.activeMatchIndex) {
          activeRanges.push(r);
        } else {
          otherRanges.push(r);
        }
      } catch {
        // Ignore stale range
      }
    }

    if (otherRanges.length > 0) {
      cssAny.highlights.set('helix-search-match', new HighlightCtor(...otherRanges));
    }
    if (activeRanges.length > 0) {
      cssAny.highlights.set('helix-search-active', new HighlightCtor(...activeRanges));
    }
  }

  function renderHud(): void {
    const modeLabel = state.mode === 'select' ? 'SEL' : 'NOR';
    const parts: string[] = [modeLabel];
    if (state.count || state.prefix) {
      parts.push(`${state.count}${state.prefix ?? ''}`);
    }
    if (state.searchQuery) {
      if (state.matches.length > 0 && state.activeMatchIndex >= 0) {
        parts.push(`/${state.searchQuery} [${state.activeMatchIndex + 1}/${state.matches.length}]`);
      } else {
        parts.push(`/${state.searchQuery} [0/0]`);
      }
    }
    if (toastText) {
      parts.push(toastText);
    }
    hudEl.textContent = parts.join('  ');
    hudEl.classList.toggle('helix-preview-hud-select', state.mode === 'select');
  }

  function showToast(msg: string): void {
    toastText = msg;
    renderHud();
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastText = '';
      renderHud();
    }, 1800);
  }

  // === Visual-Line & Viewport Motions ===
  function moveVertical(delta: number, extend: boolean): void {
    const index = getIndex();
    const len = index.text.length;
    if (len === 0) {
      window.scrollBy(0, delta * 44);
      return;
    }

    const curRect = getCharRect(index, state.head);
    if (!curRect) {
      window.scrollBy(0, delta * 44);
      return;
    }

    if (stickyX === null) stickyX = curRect.left;
    const stepDir = delta > 0 ? 1 : -1;
    const steps = Math.abs(delta);
    let pos = state.head;
    let currentY = curRect.top + curRect.height * 0.5;
    let currentLineH = Math.max(12, curRect.height);

    for (let s = 0; s < steps; s++) {
      let bestOffset = -1;
      let bestDist = Infinity;
      let targetLineY: number | null = null;

      // Scan forward or backward to find the next visual line and closest X
      let probe = pos + stepDir;
      let checked = 0;
      while (probe >= 0 && probe < len && checked < 4000) {
        checked++;
        if (index.text[probe] === '\n') {
          probe += stepDir;
          continue;
        }
        const r = getCharRect(index, probe);
        if (!r) {
          probe += stepDir;
          continue;
        }
        const midY = r.top + r.height * 0.5;
        const onNextSide =
          stepDir > 0
            ? midY > currentY + currentLineH * 0.55
            : midY < currentY - currentLineH * 0.55;

        if (onNextSide) {
          if (targetLineY === null) {
            targetLineY = midY;
          } else if (Math.abs(midY - targetLineY) > Math.max(10, r.height * 0.6)) {
            break;
          }
          const dist = Math.abs(r.left - stickyX);
          if (dist < bestDist) {
            bestDist = dist;
            bestOffset = probe;
          }
        }
        probe += stepDir;
      }

      if (bestOffset === -1) {
        // Reached top/bottom edge -> still scroll viewport if there's room
        window.scrollBy(0, stepDir * 44);
        break;
      }
      pos = bestOffset;
      const nextR = getCharRect(index, pos);
      if (nextR) {
        currentY = nextR.top + nextR.height * 0.5;
        currentLineH = Math.max(12, nextR.height);
      }
    }

    state.head = pos;
    if (!extend) state.anchor = pos;
    renderSelection(true);
  }

  function findVisualLineBounds(index: TextIndex, offset: number): { start: number; end: number } {
    const len = index.text.length;
    if (len === 0) return { start: 0, end: 0 };
    const clamped = clampOffset(offset, len - 1);
    const baseRect = getCharRect(index, clamped);
    if (!baseRect) return { start: clamped, end: clamped };
    const baseY = baseRect.top + baseRect.height * 0.5;
    const tol = Math.max(10, baseRect.height * 0.6);

    let start = clamped;
    while (start > 0) {
      if (index.text[start - 1] === '\n') break;
      const r = getCharRect(index, start - 1);
      if (!r || Math.abs(r.top + r.height * 0.5 - baseY) > tol) break;
      start--;
    }

    let end = clamped;
    while (end + 1 < len) {
      if (index.text[end + 1] === '\n') break;
      const r = getCharRect(index, end + 1);
      if (!r || Math.abs(r.top + r.height * 0.5 - baseY) > tol) break;
      end++;
    }
    return { start, end };
  }

  function snapCaretToViewport(): void {
    const index = getIndex();
    if (index.segments.length === 0) return;
    const targetY = window.innerHeight * 0.35;
    // Find first segment visible near viewport targetY
    let bestOffset = state.head;
    let bestDist = Infinity;
    for (const seg of index.segments) {
      const r = getCharRect(index, seg.start);
      if (!r) continue;
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      const dist = Math.abs(r.top - targetY);
      if (dist < bestDist) {
        bestDist = dist;
        bestOffset = seg.start;
      }
    }
    state.head = bestOffset;
    if (state.mode !== 'select') state.anchor = bestOffset;
    stickyX = null;
    renderSelection(false);
  }

  function jumpToLineNumber(lineNumber: number, extend: boolean): void {
    // VS Code markdown preview stamps `data-line="<0-based>"` on rendered blocks!
    const targetZeroBased = Math.max(0, lineNumber - 1);
    const elements = Array.from(document.querySelectorAll<HTMLElement>('[data-line]'));
    let chosen: HTMLElement | null = null;
    for (const el of elements) {
      const line = parseInt(el.getAttribute('data-line') ?? '', 10);
      if (Number.isNaN(line)) continue;
      if (line <= targetZeroBased) chosen = el;
      else break;
    }
    const index = getIndex();
    if (chosen) {
      const seg = index.segments.find((s) => chosen!.contains(s.node));
      if (seg) {
        state.head = seg.start;
        if (!extend) state.anchor = seg.start;
        stickyX = null;
        renderSelection(true);
        return;
      }
    }
    state.head = 0;
    if (!extend) state.anchor = 0;
    window.scrollTo({ top: 0 });
    renderSelection(true);
  }

  // === Search Bar ===
  function openSearchBar(direction: 1 | -1): void {
    ensureMounted();
    searchOpen = true;
    state.searchDirection = direction;
    searchPreState = { anchor: state.anchor, head: state.head };
    searchPrefixEl.textContent = direction === 1 ? '/' : '?';
    searchInputEl.value = '';
    searchCountEl.textContent = '';
    searchBarEl.hidden = false;
    searchInputEl.focus();
  }

  function closeSearchBar(cancel: boolean): void {
    searchOpen = false;
    searchBarEl.hidden = true;
    searchInputEl.blur();
    document.body?.focus();
    if (cancel && searchPreState) {
      state.anchor = searchPreState.anchor;
      state.head = searchPreState.head;
      state.matches = [];
      state.activeMatchIndex = -1;
      state.searchQuery = '';
      renderSearchHighlights();
      renderSelection(true);
    } else {
      renderSelection(true);
    }
    searchPreState = null;
  }

  function runIncrementalSearch(query: string, jump = true): void {
    state.searchQuery = query;
    const index = getIndex();
    state.matches = findPreviewMatches(index.text, query, true);
    if (state.matches.length === 0) {
      state.activeMatchIndex = -1;
      searchCountEl.textContent = query ? '0/0' : '';
      renderSearchHighlights();
      renderHud();
      return;
    }
    const origin = searchPreState ? searchPreState.head : state.head;
    const idx = pickNextMatchIndex(state.matches, origin, state.searchDirection, -1, 1);
    state.activeMatchIndex = idx;
    searchCountEl.textContent = `${idx + 1}/${state.matches.length}`;
    if (jump && idx >= 0) {
      const m = state.matches[idx];
      state.anchor = m.start;
      state.head = m.end;
      stickyX = null;
      renderSelection(true);
    }
    renderSearchHighlights();
  }

  function stepSearch(direction: 1 | -1, count: number): void {
    if (!state.searchQuery) {
      showToast('No active search');
      return;
    }
    const index = getIndex();
    if (state.matches.length === 0) {
      state.matches = findPreviewMatches(index.text, state.searchQuery, true);
    }
    if (state.matches.length === 0) {
      showToast(`Not found: ${state.searchQuery}`);
      return;
    }
    const idx = pickNextMatchIndex(
      state.matches,
      state.head,
      direction,
      state.activeMatchIndex,
      count,
    );
    state.activeMatchIndex = idx;
    const m = state.matches[idx];
    state.anchor = m.start;
    state.head = m.end;
    stickyX = null;
    renderSearchHighlights();
    renderSelection(true);
  }

  searchInputEl.addEventListener('input', () => {
    runIncrementalSearch(searchInputEl.value, true);
  });

  searchInputEl.addEventListener('keyup', (e) => {
    e.stopPropagation();
  });

  searchInputEl.addEventListener('keydown', (e) => {
    // Stop propagation so VS Code workbench shortcuts (H, L, Space, etc.) never fire while typing!
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!searchInputEl.value && state.searchQuery) {
        stepSearch(state.searchDirection, 1);
      }
      closeSearchBar(false);
    } else if (e.key === 'Escape' || (e.ctrlKey && e.key === '[')) {
      e.preventDefault();
      closeSearchBar(true);
    }
  });

  // === Clipboard Yank ===
  async function yankSelection(): Promise<void> {
    const index = getIndex();
    if (index.text.length === 0) return;
    let from = Math.min(state.anchor, state.head);
    let to = Math.max(state.anchor, state.head);
    if (from === to) {
      const line = findVisualLineBounds(index, state.head);
      from = line.start;
      to = Math.min(index.text.length, line.end + 1);
    }
    const text = index.text.slice(from, to);
    if (!text) return;

    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }
    state.mode = 'normal';
    state.anchor = state.head;
    renderSelection(false);
    showToast(ok ? `Yanked ${text.length} chars` : 'Yank failed');
  }

  // === Mouse Sync ===
  document.addEventListener('mouseup', () => {
    if (searchOpen) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const index = getIndex();
    const anchorOff = sel.anchorNode ? domPointToOffset(index, sel.anchorNode, sel.anchorOffset) : null;
    const focusOff = sel.focusNode ? domPointToOffset(index, sel.focusNode, sel.focusOffset) : null;
    if (focusOff !== null) {
      state.head = focusOff;
      state.anchor = anchorOff ?? focusOff;
      state.mode = state.anchor !== state.head ? 'select' : 'normal';
      stickyX = null;
      renderHud();
    }
  });

  // === Main Keyboard Listener ===
  window.addEventListener(
    'keydown',
    (e) => {
      if (searchOpen) return;
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          (active as HTMLElement).isContentEditable)
      ) {
        return;
      }

      const index = getIndex();
      const action = handlePreviewKey(state, index.text, e.key, {
        ctrl: e.ctrlKey,
        alt: e.altKey,
        meta: e.metaKey,
      });

      if (action.type === 'passthrough') {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      switch (action.type) {
        case 'noop':
          renderHud();
          break;
        case 'set_selection':
          stickyX = null;
          renderSelection(Boolean(action.scroll));
          break;
        case 'vertical':
          moveVertical(action.delta, action.extend);
          break;
        case 'line_edge': {
          const bounds = findVisualLineBounds(index, state.head);
          let target = bounds.start;
          if (action.edge === 'end') {
            target = bounds.end;
          } else if (action.edge === 'first_non_ws') {
            target = bounds.start;
            while (target < bounds.end && /\s/.test(index.text[target])) target++;
          }
          state.head = target;
          if (!action.extend) state.anchor = target;
          stickyX = null;
          renderSelection(true);
          break;
        }
        case 'doc_edge': {
          if (action.count !== undefined) {
            jumpToLineNumber(action.count, action.extend);
          } else if (action.edge === 'start') {
            state.head = 0;
            if (!action.extend) state.anchor = 0;
            stickyX = null;
            window.scrollTo({ top: 0 });
            renderSelection(true);
          } else {
            const end = Math.max(0, index.text.length - 1);
            state.head = end;
            if (!action.extend) state.anchor = end;
            stickyX = null;
            window.scrollTo({ top: document.documentElement.scrollHeight });
            renderSelection(true);
          }
          break;
        }
        case 'scroll_page': {
          const deltaPx = Math.round(window.innerHeight * action.factor);
          window.scrollBy({ top: deltaPx, behavior: 'auto' });
          snapCaretToViewport();
          break;
        }
        case 'view_align': {
          const rect = getCharRect(index, state.head);
          if (rect) {
            const targetTop =
              action.align === 'top'
                ? 48
                : action.align === 'bottom'
                  ? window.innerHeight - 64
                  : window.innerHeight * 0.5;
            window.scrollBy({ top: rect.top - targetTop, behavior: 'auto' });
          }
          renderHud();
          break;
        }
        case 'select_line': {
          const bounds = findVisualLineBounds(index, state.head);
          if (!action.extend) {
            state.anchor = bounds.start;
            state.head = Math.min(index.text.length, bounds.end + 1);
          } else {
            // Extend down by `count` visual lines
            const savedAnchor = Math.min(state.anchor, bounds.start);
            moveVertical(action.count, true);
            const endBounds = findVisualLineBounds(index, state.head);
            state.anchor = savedAnchor;
            state.head = Math.min(index.text.length, endBounds.end + 1);
          }
          stickyX = null;
          renderSelection(true);
          break;
        }
        case 'select_all':
          stickyX = null;
          renderSelection(false);
          break;
        case 'collapse':
          stickyX = null;
          renderSelection(false);
          break;
        case 'yank':
          void yankSelection();
          break;
        case 'open_search':
          openSearchBar(action.direction);
          break;
        case 'search_step':
          stepSearch(action.direction, action.count);
          break;
        case 'search_word': {
          let query = '';
          if (state.anchor !== state.head) {
            const from = Math.min(state.anchor, state.head);
            const to = Math.max(state.anchor, state.head);
            query = index.text.slice(from, to).trim();
          } else {
            const wr = wordRangeAt(index.text, state.head);
            if (wr) query = index.text.slice(wr.start, wr.end);
          }
          if (query) {
            const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            state.searchDirection = 1;
            searchPreState = null;
            runIncrementalSearch(escaped, false);
            stepSearch(1, 1);
          }
          break;
        }
        case 'clear_search_or_mode':
          state.anchor = state.head;
          state.matches = [];
          state.activeMatchIndex = -1;
          state.searchQuery = '';
          renderSearchHighlights();
          renderSelection(false);
          break;
      }
    },
    true,
  );

  // Initial render once DOM paints
  requestAnimationFrame(() => {
    renderHud();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initHelixMarkdownPreview, { once: true });
} else {
  initHelixMarkdownPreview();
}
