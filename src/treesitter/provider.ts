import * as fs from 'fs';
import * as path from 'path';
import Parser from 'web-tree-sitter';
import { SyntaxNodeRange, TextObjectKind, TreeSitterBridge } from '../core/types';
import { extractTextObjectRange, LANGUAGE_TO_WASM, matchesTextObjectKind } from './queries';

interface CachedTree {
  text: string;
  languageId: string;
  tree: Parser.Tree;
}

/**
 * Tree-sitter manager backed by `web-tree-sitter` (WASM) + prebuilt grammars.
 * Provides sub-millisecond AST motions (`Alt-o`, `Alt-i`, `Alt-p`, `Alt-n`, `Alt-a`, `Alt-I`)
 * and syntax-aware textobjects (`mif`/`maf`, `mit`/`mat`, `mia`/`maa`, `mic`/`mac`, `]f`/`[f`, etc.).
 */
export class TreeSitterManager implements TreeSitterBridge {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private parser: Parser | null = null;
  private languages = new Map<string, Parser.Language | null>();
  private loadingLanguages = new Map<string, Promise<Parser.Language | null>>();
  private treeCache = new Map<string, CachedTree>();
  private wasmDirs: string[];

  constructor(wasmDirs: string[]) {
    this.wasmDirs = wasmDirs;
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

    const wasmPath = this.findWasmFile(wasmName);
    if (!wasmPath) {
      this.languages.set(languageId, null);
      return false;
    }

    const loadPromise = (async () => {
      try {
        const lang = await Parser.Language.load(wasmPath);
        this.languages.set(languageId, lang);
        return lang;
      } catch {
        this.languages.set(languageId, null);
        return null;
      } finally {
        this.loadingLanguages.delete(languageId);
      }
    })();

    this.loadingLanguages.set(languageId, loadPromise);
    return (await loadPromise) !== null;
  }

  invalidate(uri: string): void {
    const cached = this.treeCache.get(uri);
    if (cached) {
      cached.tree.delete();
      this.treeCache.delete(uri);
    }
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

  private getTree(uri: string, languageId: string, text: string): Parser.Tree | null {
    if (!this.initialized || !this.parser) return null;
    const lang = this.languages.get(languageId);
    if (!lang) {
      // Trigger background preload so subsequent calls succeed immediately
      void this.ensureLanguage(languageId);
      return null;
    }

    const cached = this.treeCache.get(uri);
    if (cached && cached.text === text && cached.languageId === languageId) {
      return cached.tree;
    }

    if (cached) {
      cached.tree.delete();
    }
    this.parser.setLanguage(lang);
    const tree = this.parser.parse(text);
    this.treeCache.set(uri, { text, languageId, tree });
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
    // Climb until strictly larger than [start, end)
    while (node && node.startIndex === start && node.endIndex === end) {
      node = node.parent;
    }
    // Prefer named nodes unless no named parent exists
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

    const matches: Parser.SyntaxNode[] = [];
    const walk = (n: Parser.SyntaxNode) => {
      if (matchesTextObjectKind(n, kind)) {
        matches.push(n);
      }
      for (const child of n.namedChildren) {
        walk(child);
      }
    };
    walk(tree.rootNode);

    matches.sort((a, b) => a.startIndex - b.startIndex);

    if (direction === 'next') {
      const found = matches.find((n) => n.startIndex > offset);
      return found ? { start: found.startIndex, end: found.endIndex, type: found.type } : null;
    } else {
      for (let i = matches.length - 1; i >= 0; i--) {
        if (matches[i].startIndex < offset) {
          const found = matches[i];
          return { start: found.startIndex, end: found.endIndex, type: found.type };
        }
      }
      return null;
    }
  }
}
