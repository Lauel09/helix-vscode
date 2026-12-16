import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

function copyWasmAssets() {
  const outWasmDir = path.resolve('dist/wasm');
  fs.mkdirSync(outWasmDir, { recursive: true });

  // Remove any previously bundled language grammar WASMs — grammars are now
  // downloaded on-demand into VS Code's globalStorageUri/wasm cache on first open,
  // keeping the VSIX lightweight while supporting all 36 Tree-sitter languages!
  for (const entry of fs.readdirSync(outWasmDir)) {
    if (entry.endsWith('.wasm') && entry !== 'tree-sitter.wasm') {
      fs.unlinkSync(path.join(outWasmDir, entry));
    }
  }

  // Copy ONLY the web-tree-sitter runtime wasm (~190 KB)
  const runtimeCandidates = [
    path.resolve('node_modules/web-tree-sitter/tree-sitter.wasm'),
    path.resolve('node_modules/web-tree-sitter/web-tree-sitter.wasm'),
  ];
  for (const candidate of runtimeCandidates) {
    if (fs.existsSync(candidate)) {
      fs.copyFileSync(candidate, path.join(outWasmDir, 'tree-sitter.wasm'));
      console.log('[build] Copied tree-sitter.wasm runtime to dist/wasm (language grammars load on-demand)');
      break;
    }
  }
}

function copyMarkdownPreviewAssets() {
  fs.mkdirSync(path.resolve('dist'), { recursive: true });
  fs.copyFileSync(
    path.resolve('src/markdown/preview.css'),
    path.resolve('dist/markdown-preview.css'),
  );
}

async function main() {
  copyWasmAssets();
  copyMarkdownPreviewAssets();

  const extCtx = await esbuild.context({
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

  const previewCtx = await esbuild.context({
    entryPoints: ['src/markdown/preview-runtime.ts'],
    bundle: true,
    format: 'iife',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'browser',
    target: 'es2022',
    outfile: 'dist/markdown-preview.js',
    logLevel: 'info',
  });

  if (watch) {
    await Promise.all([extCtx.watch(), previewCtx.watch()]);
    console.log('[build] Watching for changes...');
  } else {
    await Promise.all([extCtx.rebuild(), previewCtx.rebuild()]);
    await Promise.all([extCtx.dispose(), previewCtx.dispose()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
