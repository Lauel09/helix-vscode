import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TreeSitterManager } from '../src/treesitter/provider';
import { createTestHarness } from './mock_host';

const wasmDirs = [
  path.resolve('node_modules/web-tree-sitter'),
  path.resolve('node_modules/tree-sitter-wasms/out'),
];

describe('Tree-sitter WASM AST Motions & Textobjects', () => {
  let ts: TreeSitterManager;

  beforeAll(async () => {
    ts = new TreeSitterManager(wasmDirs);
    await ts.init();
    await ts.ensureLanguage('typescript');
    await ts.ensureLanguage('python');
    await ts.ensureLanguage('rust');
  });

  afterAll(() => {
    ts.dispose();
  });

  it('distinguishes true inner (mif) vs around (maf) function in TypeScript', async () => {
    const code = [
      'function add(a: number, b: number): number {',
      '  const sum = a + b;',
      '  return sum;',
      '}',
    ].join('\n');

    const { host, keys } = createTestHarness(code, {
      uri: 'file:///math.ts',
      languageId: 'typescript',
      treeSitter: ts,
    });

    // Place cursor inside function body (`sum`)
    await keys('j', 'g', 's', 'w');

    // mif selects ONLY inner body (no braces!)
    await keys('m', 'i', 'f');
    const innerText = host.getPrimarySelectedText();
    expect(innerText).toContain('const sum = a + b;');
    expect(innerText).toContain('return sum;');
    expect(innerText.startsWith('{')).toBe(false);
    expect(innerText.endsWith('}')).toBe(false);

    // maf selects full function declaration
    await keys('m', 'a', 'f');
    expect(host.getPrimarySelectedText()).toBe(code);
  });

  it('supports true inner/around Python functions (no braces!) and parameters (mia/maa)', async () => {
    const code = [
      'def greet(name, greeting="hi"):',
      '    msg = f"{greeting}, {name}"',
      '    return msg',
      '',
      'def second():',
      '    pass',
    ].join('\n');

    const { host, keys } = createTestHarness(code, {
      uri: 'file:///app.py',
      languageId: 'python',
      treeSitter: ts,
    });

    // Cursor on `name` parameter
    await keys('f', 'n', ';', 'm', 'i', 'a');
    expect(host.getPrimarySelectedText()).toBe('name');

    await keys('m', 'a', 'a');
    expect(host.getPrimarySelectedText()).toBe('name, ');

    // Move into body and run mif vs maf
    await keys('j', 'g', 's', 'm', 'i', 'f');
    expect(host.getPrimarySelectedText()).toContain('msg = f"{greeting}, {name}"');
    expect(host.getPrimarySelectedText()).not.toContain('def greet');

    await keys('m', 'a', 'f');
    expect(host.getPrimarySelectedText()).toContain('def greet');
    expect(host.getPrimarySelectedText()).toContain('return msg');

    // Unimpaired ]f jumps to next function `second`!
    await keys(';', ']', 'f');
    expect(host.getPrimarySelectedText()).toContain('def second():');
  });

  it('supports Alt-o expand, Alt-i shrink, Alt-n next sibling, Alt-p prev sibling in Rust', async () => {
    const code = 'fn calc(x: i32, y: i32) -> i32 { x + y }';
    const { host, keys } = createTestHarness(code, {
      uri: 'file:///lib.rs',
      languageId: 'rust',
      treeSitter: ts,
    });

    // Move to `x` inside `x: i32`
    await keys('f', 'x', ';');
    expect(host.getPrimarySelectedText()).toBe('x');

    // Expand to parameter `x: i32`
    await keys('A-o');
    expect(host.getPrimarySelectedText()).toBe('x: i32');

    // Next sibling -> `y: i32`
    await keys('A-n');
    expect(host.getPrimarySelectedText()).toBe('y: i32');

    // Prev sibling -> `x: i32`
    await keys('A-p');
    expect(host.getPrimarySelectedText()).toBe('x: i32');

    // Shrink -> `x`
    await keys('A-i');
    expect(host.getPrimarySelectedText()).toBe('x');
  });

  it('supports Zig functions, structs, tests, and incremental AST edits', async () => {
    const ok = await ts.ensureLanguage('zig');
    expect(ok).toBe(true);

    const code = [
      'const Point = struct { x: i32, y: i32 };',
      'pub fn add(a: i32, b: i32) i32 {',
      '    return a + b;',
      '}',
      'pub fn mul(a: i32, b: i32) i32 {',
      '    return a * b;',
      '}',
    ].join('\n');

    const { host, keys } = createTestHarness(code, {
      uri: 'file:///main.zig',
      languageId: 'zig',
      treeSitter: ts,
    });

    // Jump to first function and check inner vs around
    await keys(']', 'f');
    expect(host.getPrimarySelectedText()).toContain('pub fn add');
    await keys('m', 'i', 'f');
    expect(host.getPrimarySelectedText().trim()).toBe('return a + b;');
    await keys('m', 'a', 'f');
    expect(host.getPrimarySelectedText()).toContain('pub fn add');

    // Jump to next function `mul` via TreeCursor
    await keys(';', ']', 'f');
    expect(host.getPrimarySelectedText()).toContain('pub fn mul');

    // Incremental edit: rename `add` -> `sum` in-place and re-query
    const edited = code.replace('add', 'sum');
    const idx = code.indexOf('add');
    ts.applyEdit('file:///main.zig', {
      startIndex: idx,
      oldEndIndex: idx + 3,
      newEndIndex: idx + 3,
      startPosition: { row: 1, column: 7 },
      oldEndPosition: { row: 1, column: 10 },
      newEndPosition: { row: 1, column: 10 },
    });
    const nextFn = ts.findAdjacentTextObject('file:///main.zig', 'zig', edited, 0, 'function', 'next');
    expect(nextFn).not.toBeNull();
    expect(edited.slice(nextFn!.start, nextFn!.end)).toContain('pub fn sum');
  });

  it('downloads missing grammars on-demand into cacheDir and reuses disk cache', async () => {
    const fs = await import('fs');
    const os = await import('os');
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-ts-cache-'));
    const realZigWasm = fs.readFileSync(path.resolve('node_modules/tree-sitter-wasms/out/tree-sitter-zig.wasm'));
    let fetchCalls = 0;

    const mgr = new TreeSitterManager([path.resolve('node_modules/web-tree-sitter')], {
      cacheDir,
      autoDownload: true,
      downloadBaseUrls: ['https://example.invalid/grammars'],
      fetchImpl: (async () => {
        fetchCalls++;
        return new Response(realZigWasm, { status: 200 });
      }) as unknown as typeof fetch,
    });

    try {
      expect(await mgr.ensureLanguage('zig')).toBe(true);
      expect(fetchCalls).toBe(1);
      expect(fs.existsSync(path.join(cacheDir, 'tree-sitter-zig.wasm'))).toBe(true);

      // Second manager pointing to same cacheDir should load straight from disk with 0 fetches
      const mgr2 = new TreeSitterManager([path.resolve('node_modules/web-tree-sitter')], {
        cacheDir,
        autoDownload: true,
        downloadBaseUrls: ['https://example.invalid/grammars'],
        fetchImpl: (async () => {
          fetchCalls++;
          return new Response(null, { status: 500 });
        }) as unknown as typeof fetch,
      });
      expect(await mgr2.ensureLanguage('zig')).toBe(true);
      expect(fetchCalls).toBe(1);
      mgr2.dispose();
    } finally {
      mgr.dispose();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('registers expanded WASM grammars and supports ]e/[e entry motions and ]A/[A parameter swap', async () => {
    const { LANGUAGE_TO_WASM } = await import('../src/treesitter/queries');
    for (const lang of ['zig', 'swift', 'kotlin', 'lua', 'nix', 'sql', 'markdown', 'dockerfile']) {
      expect(LANGUAGE_TO_WASM[lang]).toBeTruthy();
    }

    const code = 'function demo(first: number, second: string, third: boolean) {\n  const obj = { a: 1, b: 2 };\n}\n';
    const { host, engine, keys } = createTestHarness(code, {
      uri: 'file:///ast_extra.ts',
      languageId: 'typescript',
      treeSitter: ts,
    });

    // Place cursor on `first` (offset 14) and swap with next parameter (]A)
    engine.syncSelectionsFromHost([{ anchor: 14, head: 15 }], 0);
    await keys(']', 'A');
    expect(host.doc.text).toContain('function demo(second: string, first: number, third: boolean)');

    // Swap back with previous parameter ([A)
    await keys('[', 'A');
    expect(host.doc.text).toContain('function demo(first: number, second: string, third: boolean)');

    // Navigate object entries with ]e / [e
    const objStart = host.doc.text.indexOf('{');
    engine.syncSelectionsFromHost([{ anchor: objStart, head: objStart + 1 }], 0);
    await keys(']', 'e');
    expect(host.getPrimarySelectedText()).toBe('a: 1');
    await keys(';', ']', 'e');
    expect(host.getPrimarySelectedText()).toBe('b: 2');
    await keys('[', 'e');
    expect(host.getPrimarySelectedText()).toBe('a: 1');
  });
});
