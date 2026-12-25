import * as path from 'path';
import { performance } from 'perf_hooks';
import { TextDocumentModel } from '../src/core/document';
import {
  filterSelectionsByRegex,
  selectRegexInSelections,
  splitSelectionsOnNewline,
  splitSelectionsOnRegex,
} from '../src/core/search';
import { SelectionSet } from '../src/core/selection';
import { TreeSitterManager } from '../src/treesitter/provider';

const LINE_COUNT = 100_000;

function generateLargeTypeScriptFile(lines: number): string {
  const parts: string[] = [];
  for (let i = 0; i < lines; i++) {
    if (i % 50 === 0) {
      parts.push(`export function computeValue_${i}(a: number, b: number): number { return a + b + ${i}; }`);
    } else {
      parts.push(`const item_${i} = { key: "val_${i}", count: ${i}, active: ${i % 2 === 0} };`);
    }
  }
  return parts.join('\n');
}

async function runBenchmarks() {
  console.log(`\nHelix-VSCode Large-File Performance Benchmark (${LINE_COUNT.toLocaleString()} lines)\n`);

  const tGen0 = performance.now();
  const source = generateLargeTypeScriptFile(LINE_COUNT);
  const doc = new TextDocumentModel(source);
  const tGen1 = performance.now();
  console.log(
    `[Setup] Generated ${doc.lineCount.toLocaleString()} lines (${(source.length / 1024 / 1024).toFixed(2)} MB) in ${(tGen1 - tGen0).toFixed(1)} ms`,
  );

  const fullSel = SelectionSet.single({ anchor: 0, head: doc.length });

  // 1. Multi-cursor `s` (select regex across entire 100k-line file)
  const tS0 = performance.now();
  const fnMatches = selectRegexInSelections(fullSel, doc, 'computeValue_\\d+', true);
  const tS1 = performance.now();
  console.log(
    `[s select_regex]        ${fnMatches?.length.toLocaleString() ?? 0} selections in ${(tS1 - tS0).toFixed(1)} ms`,
  );

  // 2. Multi-cursor `Alt-s` (split selection on newline — 10k-line block)
  const blockEnd = doc.lineEnd(9_999);
  const blockSel = SelectionSet.single({ anchor: 0, head: blockEnd });
  const tAltS0 = performance.now();
  const lineSels = splitSelectionsOnNewline(blockSel, doc);
  const tAltS1 = performance.now();
  console.log(
    `[Alt-s split_newline]   ${lineSels.length.toLocaleString()} selections in ${(tAltS1 - tAltS0).toFixed(1)} ms`,
  );

  // 3. Multi-cursor `K` (keep matching regex across 10k line selections)
  const tK0 = performance.now();
  const kept = filterSelectionsByRegex(lineSels, doc, 'active: true', true, true);
  const tK1 = performance.now();
  console.log(
    `[K keep_selections]     ${kept?.length.toLocaleString() ?? 0} kept from ${lineSels.length.toLocaleString()} in ${(tK1 - tK0).toFixed(1)} ms`,
  );

  // 4. Multi-cursor `S` (split selections on comma across 5k selections)
  const tSplit0 = performance.now();
  const splitSels = splitSelectionsOnRegex(kept ?? lineSels, doc, ',\\s*', true);
  const tSplit1 = performance.now();
  console.log(
    `[S split_selection]     ${splitSels.length.toLocaleString()} selections in ${(tSplit1 - tSplit0).toFixed(1)} ms`,
  );

  // 5. Tree-sitter AST navigation (initial parse + ]f jump + incremental tree.edit())
  const ts = new TreeSitterManager([
    path.resolve('node_modules/web-tree-sitter'),
    path.resolve('node_modules/tree-sitter-wasms/out'),
  ]);
  await ts.init();
  const loaded = await ts.ensureLanguage('typescript');
  if (loaded) {
    // 20k-line TypeScript AST benchmark (typical huge production file)
    const tsSource = generateLargeTypeScriptFile(20_000);
    const uri = 'file:///bench_20k.ts';

    const tParse0 = performance.now();
    const firstFn = ts.findAdjacentTextObject(uri, 'typescript', tsSource, 0, 'function', 'next');
    const tParse1 = performance.now();
    console.log(
      `[TS initial parse + ]f] 20k lines -> matched=${Boolean(firstFn)} in ${(tParse1 - tParse0).toFixed(1)} ms`,
    );

    const tNav0 = performance.now();
    let offset = firstFn ? firstFn.end : 0;
    let hops = 0;
    for (let i = 0; i < 100; i++) {
      const next = ts.findAdjacentTextObject(uri, 'typescript', tsSource, offset, 'function', 'next');
      if (!next) break;
      offset = next.end;
      hops++;
    }
    const tNav1 = performance.now();
    console.log(
      `[TS 100x ]f AST jumps]  ${hops} hops in ${(tNav1 - tNav0).toFixed(1)} ms (${((tNav1 - tNav0) / Math.max(1, hops)).toFixed(2)} ms/hop)`,
    );

    // Incremental edit at line 0
    const edited = tsSource.replace('computeValue_0', 'computeValue_X');
    const idx = tsSource.indexOf('computeValue_0');
    const tInc0 = performance.now();
    ts.applyEdit(uri, {
      startIndex: idx,
      oldEndIndex: idx + 14,
      newEndIndex: idx + 14,
      startPosition: { row: 0, column: idx },
      oldEndPosition: { row: 0, column: idx + 14 },
      newEndPosition: { row: 0, column: idx + 14 },
    });
    const afterInc = ts.findAdjacentTextObject(uri, 'typescript', edited, 0, 'function', 'next');
    const tInc1 = performance.now();
    console.log(
      `[TS incremental edit]   20k lines re-parse + ]f matched=${Boolean(afterInc)} in ${(tInc1 - tInc0).toFixed(1)} ms`,
    );
  }
  ts.dispose();
  console.log('');
}

runBenchmarks().catch((err) => {
  console.error(err);
  process.exit(1);
});
