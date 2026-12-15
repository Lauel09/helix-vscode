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
});
