import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const CORE_GRAMMARS = [
  'tree-sitter-typescript.wasm',
  'tree-sitter-tsx.wasm',
  'tree-sitter-javascript.wasm',
  'tree-sitter-python.wasm',
  'tree-sitter-rust.wasm',
  'tree-sitter-go.wasm',
  'tree-sitter-c.wasm',
  'tree-sitter-cpp.wasm',
  'tree-sitter-java.wasm',
  'tree-sitter-json.wasm',
  'tree-sitter-html.wasm',
  'tree-sitter-css.wasm',
  'tree-sitter-bash.wasm',
  'tree-sitter-ruby.wasm',
  'tree-sitter-c_sharp.wasm',
  'tree-sitter-php.wasm',
  'tree-sitter-yaml.wasm',
  'tree-sitter-toml.wasm',
];

function copyWasmAssets() {
  const outWasmDir = path.resolve('dist/wasm');
  fs.mkdirSync(outWasmDir, { recursive: true });

  // Copy web-tree-sitter runtime wasm
  const runtimeCandidates = [
    path.resolve('node_modules/web-tree-sitter/tree-sitter.wasm'),
    path.resolve('node_modules/web-tree-sitter/web-tree-sitter.wasm'),
  ];
  for (const candidate of runtimeCandidates) {
    if (fs.existsSync(candidate)) {
      fs.copyFileSync(candidate, path.join(outWasmDir, 'tree-sitter.wasm'));
      break;
    }
  }

  // Copy prebuilt language grammar wasms from tree-sitter-wasms
  const grammarSrcDir = path.resolve('node_modules/tree-sitter-wasms/out');
  if (fs.existsSync(grammarSrcDir)) {
    let copied = 0;
    for (const file of CORE_GRAMMARS) {
      const src = path.join(grammarSrcDir, file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(outWasmDir, file));
        copied++;
      }
    }
    console.log(`[build] Copied ${copied} Tree-sitter WASM grammars to dist/wasm`);
  }
}

async function main() {
  copyWasmAssets();

  const ctx = await esbuild.context({
    entryPoints: ['src/vscode/extension.ts'],
    bundle: true,
    format: 'cjs',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'node',
    target: 'node18',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    logLevel: 'info',
  });

  if (watch) {
    await ctx.watch();
    console.log('[build] Watching for changes...');
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
