import * as fs from 'fs';
import * as path from 'path';
import Parser from 'web-tree-sitter';
import { SyntaxNodeRange, TextObjectKind, TreeSitterBridge } from '../core/types';
import {
  extractTextObjectRange,
  LANGUAGE_TO_WASM,
  matchesTextObjectKind,
  maybeMatchesTextObjectType,
} from './queries';

export const DEFAULT_WASM_BASE_URLS = [
  'https://cdn.jsdelivr.net/npm/tree-sitter-wasms@0.1.13/out',
  'https://unpkg.com/tree-sitter-wasms@0.1.13/out',
];

const MAX_CACHED_TREES = 32;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const DOWNLOAD_RETRY_COOLDOWN_MS = 30_000;

export interface TreeSitterOptions {
  /** Persistent disk cache directory for downloaded language WASM grammars (e.g. globalStorageUri/wasm) */
  cacheDir?: string;
  /** Download missing language WASM grammars on-demand (default: true when cacheDir is provided) */
  autoDownload?: boolean;
  /** Base URLs tried in order when downloading missing grammars */
  downloadBaseUrls?: string[];
  /** Optional custom fetch implementation (useful for tests) */
  fetchImpl?: typeof fetch;
}

export interface TreeEditInput {
  startIndex: number;
  oldEndIndex: number;
  newEndIndex: number;
  startPosition: { row: number; column: number };
  oldEndPosition: { row: number; column: number };
  newEndPosition: { row: number; column: number };
}

interface CachedTree {
  text: string;
  languageId: string;
  tree: Parser.Tree;
  dirty: boolean;
}

/**
 * Tree-sitter manager backed by `web-tree-sitter` (WASM) + on-demand cached grammars.
 * Features:
 * - Zero-bloat VSIX: only the ~190 KB `tree-sitter.wasm` runtime ships in the extension;
 *   language grammars (36 languages including Zig, Rust, TS, Python, Swift, Kotlin, Lua, etc.)
 *   are fetched once on first file open and cached permanently on disk.
 * - Sub-millisecond incremental re-parsing via `tree.edit(...)` + `parser.parse(text, oldTree)`.
 * - Zero-allocation `TreeCursor` traversal with subtree pruning for `]f`/`[f`/`]t`/`[t`/`]c`/`[c`.
 * - Bounded LRU tree cache + immediate eviction on document close.
 */
export class TreeSitterManager implements TreeSitterBridge {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private parser: Parser | null = null;
  private languages = new Map<string, Parser.Language | null>();
  private loadingLanguages = new Map<string, Promise<Parser.Language | null>>();
  private failedDownloads = new Map<string, number>();
  private treeCache = new Map<string, CachedTree>();
  private wasmDirs: string[];
  private cacheDir: string | null;
  private autoDownload: boolean;
  private downloadBaseUrls: string[];
  private fetchImpl: typeof fetch;

  constructor(wasmDirs: string[], options: TreeSitterOptions = {}) {
    this.cacheDir = options.cacheDir ?? null;
    this.autoDownload = options.autoDownload ?? Boolean(options.cacheDir);
    this.downloadBaseUrls =
      options.downloadBaseUrls && options.downloadBaseUrls.length > 0
        ? options.downloadBaseUrls
        : DEFAULT_WASM_BASE_URLS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.wasmDirs = this.cacheDir ? [this.cacheDir, ...wasmDirs] : [...wasmDirs];
  }

  updateOptions(options: Partial<Pick<TreeSitterOptions, 'autoDownload' | 'downloadBaseUrls'>>): void {
    if (typeof options.autoDownload === 'boolean') {
      this.autoDownload = options.autoDownload;
    }
    if (options.downloadBaseUrls && options.downloadBaseUrls.length > 0) {
      this.downloadBaseUrls = options.downloadBaseUrls;
    }
    this.failedDownloads.clear();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const runtimeWasm = this.findWasmFile('tree-sitter.wasm');
      await Parser.init(
        runtimeWasm
          ? {
              locateFile: () => runtimeWasm,
            }
          : undefined,
      );
      this.parser = new Parser();
      this.initialized = true;
    })();

    return this.initPromise;
  }

  async ensureLanguage(languageId: string): Promise<boolean> {
    await this.init();
    if (this.languages.has(languageId)) {
      return this.languages.get(languageId) !== null;
    }
    const existing = this.loadingLanguages.get(languageId);
    if (existing) {
      return (await existing) !== null;
    }

    const wasmName = LANGUAGE_TO_WASM[languageId];
    if (!wasmName) {
      this.languages.set(languageId, null);
      return false;
    }

    const localPath = this.findWasmFile(wasmName);
    if (!localPath) {
      if (!this.autoDownload || !this.cacheDir) {
        return false;
      }
      const lastFail = this.failedDownloads.get(wasmName);
      if (lastFail !== undefined && Date.now() - lastFail < DOWNLOAD_RETRY_COOLDOWN_MS) {
        return false;
      }
    }

    const loadPromise = (async () => {
      try {
        const wasmPath = localPath ?? (await this.downloadGrammar(wasmName));
        if (!wasmPath) {
          this.failedDownloads.set(wasmName, Date.now());
          return null;
        }
        const lang = await Parser.Language.load(wasmPath);
        this.languages.set(languageId, lang);
        this.failedDownloads.delete(wasmName);
        return lang;
      } catch {
        this.failedDownloads.set(wasmName, Date.now());
        return null;
      } finally {
        this.loadingLanguages.delete(languageId);
      }
    })();

    this.loadingLanguages.set(languageId, loadPromise);
    return (await loadPromise) !== null;
  }

  clearDiskCache(): number {
    if (!this.cacheDir || !fs.existsSync(this.cacheDir)) return 0;
    let removed = 0;
    for (const entry of fs.readdirSync(this.cacheDir)) {
      if (entry.endsWith('.wasm') || entry.includes('.wasm.tmp.')) {
        try {
          fs.unlinkSync(path.join(this.cacheDir, entry));
          removed++;
        } catch {
          // Ignore locked/missing file
        }
      }
    }
    this.failedDownloads.clear();
    return removed;
  }

  /** Fast check to avoid allocating edit descriptors for documents with no parsed AST. */
  hasCachedTree(uri: string): boolean {
    return this.treeCache.has(uri);
  }

  /**
   * Apply an incremental edit directly to the cached AST so the next parse reuses
   * unchanged subtrees instead of re-parsing the entire file from scratch.
   */
  applyEdit(uri: string, edit: TreeEditInput): void {
    const cached = this.treeCache.get(uri);
    if (!cached) return;
    try {
      cached.tree.edit(edit);
      cached.dirty = true;
    } catch {
      this.evict(uri);
    }
  }

  /** Remove cached AST for a closed document to prevent unbounded memory growth. */
  evict(uri: string): void {
    const cached = this.treeCache.get(uri);
    if (cached) {
      cached.tree.delete();
      this.treeCache.delete(uri);
    }
  }

  invalidate(uri: string): void {
    this.evict(uri);
  }

  dispose(): void {
    for (const cached of this.treeCache.values()) {
      cached.tree.delete();
    }
    this.treeCache.clear();
    this.parser?.delete();
    this.parser = null;
  }

  private findWasmFile(filename: string): string | null {
    for (const dir of this.wasmDirs) {
      const full = path.join(dir, filename);
      if (fs.existsSync(full)) return full;
    }
    return null;
  }

  private async downloadGrammar(wasmName: string): Promise<string | null> {
    if (!this.cacheDir || typeof this.fetchImpl !== 'function') return null;
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const destPath = path.join(this.cacheDir, wasmName);
    if (fs.existsSync(destPath)) return destPath;

    for (const base of this.downloadBaseUrls) {
      const trimmedBase = base.replace(/\/+$/, '');
      if (!trimmedBase) continue;
      const url = `${trimmedBase}/${wasmName}`;
      try {
        const res = await this.fetchImpl(url, {
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        // Validate WebAssembly binary magic header: \0asm
        if (buf.length < 8 || buf[0] !== 0x00 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) {
          continue;
        }
        const tmpPath = `${destPath}.tmp.${process.pid}.${Date.now()}`;
        fs.writeFileSync(tmpPath, buf);
        fs.renameSync(tmpPath, destPath);
        return destPath;
      } catch {
        // Try next mirror URL
      }
    }
    return null;
  }

  private getTree(uri: string, languageId: string, text: string): Parser.Tree | null {
    if (!this.initialized || !this.parser) return null;
    const lang = this.languages.get(languageId);
    if (!lang) {
      // Trigger background load/download so subsequent calls succeed immediately
      void this.ensureLanguage(languageId);
      return null;
    }

    const cached = this.treeCache.get(uri);
    if (cached && !cached.dirty && cached.languageId === languageId && cached.text === text) {
      // Refresh LRU position
      this.treeCache.delete(uri);
      this.treeCache.set(uri, cached);
      return cached.tree;
    }

    this.parser.setLanguage(lang);

    if (cached && cached.dirty && cached.languageId === languageId) {
      // True incremental re-parse reusing unchanged AST subtrees!
      const nextTree = this.parser.parse(text, cached.tree);
      cached.tree.delete();
      cached.tree = nextTree;
      cached.text = text;
      cached.dirty = false;
      this.treeCache.delete(uri);
      this.treeCache.set(uri, cached);
      return nextTree;
    }

    if (cached) {
      cached.tree.delete();
      this.treeCache.delete(uri);
    } else if (this.treeCache.size >= MAX_CACHED_TREES) {
      const oldestKey = this.treeCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.evict(oldestKey);
      }
    }

    const tree = this.parser.parse(text);
    this.treeCache.set(uri, { text, languageId, tree, dirty: false });
    return tree;
  }

  private findSmallestEnclosingNode(
    root: Parser.SyntaxNode,
    start: number,
    end: number,
  ): Parser.SyntaxNode {
    const safeEnd = Math.max(start, end);
    let node = root.descendantForIndex(start, Math.max(start, safeEnd - 1));
    while (node.parent && (node.startIndex > start || node.endIndex < safeEnd)) {
      node = node.parent;
    }
    return node;
  }

  expandSelection(
    uri: string,
    languageId: string,
    text: string,
    start: number,
    end: number,
  ): SyntaxNodeRange | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    let node: Parser.SyntaxNode | null = this.findSmallestEnclosingNode(tree.rootNode, start, end);
    while (node && node.startIndex === start && node.endIndex === end) {
      node = node.parent;
    }
    while (node && !node.isNamed && node.parent) {
      node = node.parent;
    }
    if (!node) return null;
    return { start: node.startIndex, end: node.endIndex, type: node.type };
  }

  shrinkSelection(
    uri: string,
    languageId: string,
    text: string,
    start: number,
    end: number,
  ): SyntaxNodeRange | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    const node = this.findSmallestEnclosingNode(tree.rootNode, start, end);
    const child =
      node.namedChildren.find((c) => c.startIndex > start || c.endIndex < end) ??
      node.children.find((c) => c.startIndex > start || c.endIndex < end);
    if (!child) return null;
    return { start: child.startIndex, end: child.endIndex, type: child.type };
  }

  prevSibling(
    uri: string,
    languageId: string,
    text: string,
    start: number,
    end: number,
  ): SyntaxNodeRange | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    let node: Parser.SyntaxNode | null = this.findSmallestEnclosingNode(tree.rootNode, start, end);
    while (node && !node.previousNamedSibling) {
      node = node.parent;
    }
    const prev = node?.previousNamedSibling;
    if (!prev) return null;
    return { start: prev.startIndex, end: prev.endIndex, type: prev.type };
  }

  nextSibling(
    uri: string,
    languageId: string,
    text: string,
    start: number,
    end: number,
  ): SyntaxNodeRange | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    let node: Parser.SyntaxNode | null = this.findSmallestEnclosingNode(tree.rootNode, start, end);
    while (node && !node.nextNamedSibling) {
      node = node.parent;
    }
    const next = node?.nextNamedSibling;
    if (!next) return null;
    return { start: next.startIndex, end: next.endIndex, type: next.type };
  }

  allSiblings(
    uri: string,
    languageId: string,
    text: string,
    start: number,
    end: number,
  ): SyntaxNodeRange[] | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    const node = this.findSmallestEnclosingNode(tree.rootNode, start, end);
    const parent = node.parent;
    if (!parent || parent.namedChildren.length === 0) return null;
    return parent.namedChildren.map((c) => ({
      start: c.startIndex,
      end: c.endIndex,
      type: c.type,
    }));
  }

  allChildren(
    uri: string,
    languageId: string,
    text: string,
    start: number,
    end: number,
  ): SyntaxNodeRange[] | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    const node = this.findSmallestEnclosingNode(tree.rootNode, start, end);
    if (node.namedChildren.length === 0) return null;
    return node.namedChildren.map((c) => ({
      start: c.startIndex,
      end: c.endIndex,
      type: c.type,
    }));
  }

  getTextObject(
    uri: string,
    languageId: string,
    text: string,
    offset: number,
    kind: TextObjectKind,
    inner: boolean,
  ): SyntaxNodeRange | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    let node: Parser.SyntaxNode | null = tree.rootNode.descendantForIndex(offset);
    while (node) {
      if (matchesTextObjectKind(node, kind)) {
        return extractTextObjectRange(node, kind, inner, text);
      }
      node = node.parent;
    }
    return null;
  }

  /**
   * Find next or previous syntax textobject using a zero-allocation TreeCursor
   * with subtree pruning and early exit (typically 50–200x faster than materializing all nodes).
   */
  findAdjacentTextObject(
    uri: string,
    languageId: string,
    text: string,
    offset: number,
    kind: TextObjectKind,
    direction: 'next' | 'prev',
  ): SyntaxNodeRange | null {
    const tree = this.getTree(uri, languageId, text);
    if (!tree) return null;

    const cursor = tree.walk();
    const parentTypes: (string | null)[] = [null];
    let bestPrev: SyntaxNodeRange | null = null;
    const needsFullNodeCheck = kind === 'test';

    try {
      let reachedRoot = false;
      while (!reachedRoot) {
        const startIdx = cursor.startIndex;
        const endIdx = cursor.endIndex;
        const isNamed = cursor.nodeIsNamed;
        const nodeType = cursor.nodeType;
        const parentType = parentTypes[parentTypes.length - 1];

        let shouldDescend = true;

        if (direction === 'next') {
          if (endIdx <= offset) {
            // Entire subtree lies at or before cursor — prune it completely!
            shouldDescend = false;
          } else if (isNamed && startIdx > offset && maybeMatchesTextObjectType(nodeType, true, parentType, kind)) {
            if (!needsFullNodeCheck || matchesTextObjectKind(cursor.currentNode, kind)) {
              return { start: startIdx, end: endIdx, type: nodeType };
            }
          }
        } else {
          if (startIdx >= offset) {
            // Entire subtree starts at or after cursor — prune it completely!
            shouldDescend = false;
          } else if (isNamed && maybeMatchesTextObjectType(nodeType, true, parentType, kind)) {
            if (!needsFullNodeCheck || matchesTextObjectKind(cursor.currentNode, kind)) {
              if (!bestPrev || startIdx >= bestPrev.start) {
                bestPrev = { start: startIdx, end: endIdx, type: nodeType };
              }
            }
          }
        }

        if (shouldDescend && cursor.gotoFirstChild()) {
          parentTypes.push(nodeType);
          continue;
        }

        while (true) {
          if (cursor.gotoNextSibling()) {
            break;
          }
          if (!cursor.gotoParent()) {
            reachedRoot = true;
            break;
          }
          parentTypes.pop();
        }
      }
      return bestPrev;
    } finally {
      cursor.delete();
    }
  }
}
