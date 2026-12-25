import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * VS Code Extension Host integration test launcher powered by `@vscode/test-electron`.
 * Run with: `npm run build && npm run test:integration`
 */
async function main() {
  let runTests;
  try {
    ({ runTests } = await import('@vscode/test-electron'));
  } catch {
    console.error(
      'Missing @vscode/test-electron. Install it with: npm i -D @vscode/test-electron',
    );
    process.exit(1);
  }

  const extensionDevelopmentPath = path.resolve(__dirname, '../..');
  const extensionTestsPath = path.resolve(__dirname, './suite/index.mjs');

  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: ['--disable-extensions'],
  });
}

main().catch((err) => {
  console.error('Failed to run VS Code integration tests:', err);
  process.exit(1);
});
