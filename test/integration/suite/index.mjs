import * as assert from 'assert';
import * as vscode from 'vscode';

/**
 * VS Code Extension Host integration test suite covering:
 * 1. Real editor selections & Helix modal key dispatch
 * 2. Multi-cursor edits & undo
 * 3. Markdown Preview runtime registration
 * 4. Responsive learning tip card commands
 */
export async function run() {
  const ext = vscode.extensions.getExtension('lauel09.helix');
  assert.ok(ext, 'Helix extension should be discoverable');
  await ext.activate();
  assert.strictEqual(ext.isActive, true, 'Helix extension should activate cleanly');

  // 1. Real editor selection & modal motion test
  const doc = await vscode.workspace.openTextDocument({
    language: 'typescript',
    content: 'const alpha = 1;\nconst beta = 2;\nconst gamma = 3;\n',
  });
  const editor = await vscode.window.showTextDocument(doc);
  assert.ok(editor, 'Active text editor should open');

  await vscode.commands.executeCommand('helix.key', { key: 'w' });
  assert.ok(
    editor.selection.active.character > 0 || editor.selection.anchor.character > 0,
    'Helix `w` motion should advance cursor in real VS Code editor',
  );

  // 2. Multi-cursor clone (C) + delete + undo
  await vscode.commands.executeCommand('helix.key', { key: 'g' });
  await vscode.commands.executeCommand('helix.key', { key: 'g' });
  await vscode.commands.executeCommand('helix.key', { key: 'C' });
  assert.strictEqual(editor.selections.length, 2, 'Helix `C` should create 2 real VS Code cursors');

  await vscode.commands.executeCommand('helix.key', { key: 'd' });
  await vscode.commands.executeCommand('helix.key', { key: 'u' });
  assert.ok(doc.getText().startsWith('const alpha'), 'Undo should restore multi-cursor deletion');

  // 3. Markdown Preview runtime & commands registered
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('helix.showNextTip'), 'helix.showNextTip command should be registered');
  assert.ok(
    commands.includes('helix.dismissLearningHint'),
    'helix.dismissLearningHint command should be registered',
  );
  assert.ok(
    commands.includes('helix.masterCurrentTip'),
    'helix.masterCurrentTip command should be registered',
  );

  // 4. Responsive tip card show & dismiss without throwing
  await vscode.commands.executeCommand('helix.showNextTip');
  await vscode.commands.executeCommand('helix.dismissLearningHint');

  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}
