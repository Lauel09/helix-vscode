import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DEFAULT_CONFIG, mergeUserConfig, parseHelixConfigToml } from '../core/config';
import { HelixEngine } from '../core/engine';
import { HelixConfig, HelixRange } from '../core/types';
import { TreeSitterManager } from '../treesitter/provider';
import { VSCodeHost } from './host';
import { HelixMenuController, openHelixCommandPalette } from './menus';
import { HelixUI } from './ui';

let extensionEnabled = true;
let typeSub: vscode.Disposable | undefined;
let ui: HelixUI | undefined;
let menuController: HelixMenuController | undefined;
let treeSitter: TreeSitterManager | undefined;
let engine: HelixEngine | undefined;
let host: VSCodeHost | undefined;
let keyQueue: Promise<void> = Promise.resolve();

function enqueueKeyWork(fn: () => Promise<void>): Promise<void> {
  keyQueue = keyQueue.then(fn, fn);
  return keyQueue;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('helix');
  extensionEnabled = cfg.get<boolean>('enabled', true);

  ui = new HelixUI();
  menuController = new HelixMenuController();

  // Initialize Tree-sitter WASM manager
  const wasmDirs = [
    path.join(context.extensionPath, 'dist', 'wasm'),
    path.join(context.extensionPath, 'node_modules', 'web-tree-sitter'),
    path.join(context.extensionPath, 'node_modules', 'tree-sitter-wasms', 'out'),
  ];
  treeSitter = new TreeSitterManager(wasmDirs);
  if (cfg.get<boolean>('treeSitter.enabled', true)) {
    void treeSitter.init().then(() => {
      const lang = vscode.window.activeTextEditor?.document.languageId;
      if (lang) void treeSitter?.ensureLanguage(lang);
    });
  }

  const loadConfig = async (): Promise<HelixConfig> => {
    const vsCfg = vscode.workspace.getConfiguration('helix');
    let merged: HelixConfig = { ...DEFAULT_CONFIG };

    // 1. Load ~/.config/helix/config.toml if enabled and present
    if (vsCfg.get<boolean>('autoLoadConfigToml', true) && host) {
      const tomlPath = host.resolveConfigTomlPath();
      if (fs.existsSync(tomlPath)) {
        try {
          const raw = fs.readFileSync(tomlPath, 'utf8');
          merged = parseHelixConfigToml(raw, merged);
        } catch (err) {
          console.warn('[helix-vscode] Failed to parse config.toml:', err);
        }
      }
    }

    // 2. Apply VS Code settings overrides on top
    merged = mergeUserConfig(merged, {
      smartCaseSearch: vsCfg.get<boolean>('smartCaseSearch', merged.smartCaseSearch),
      wrapAroundSearch: vsCfg.get<boolean>('wrapAroundSearch', merged.wrapAroundSearch),
      textWidth: vsCfg.get<number>('textWidth', merged.textWidth),
      lineNumber: vsCfg.get<'unchanged' | 'absolute' | 'relative'>('lineNumber', merged.lineNumber),
      showWhichKey: vsCfg.get<boolean>('showWhichKey', merged.showWhichKey),
      whichKeyDelayMs: vsCfg.get<number>('whichKeyDelayMs', merged.whichKeyDelayMs),
      shell: vsCfg.get<string[]>('shell', merged.shell),
      keys: {
        normal: vsCfg.get<Record<string, unknown>>('keys.normal', {}),
        select: vsCfg.get<Record<string, unknown>>('keys.select', {}),
        insert: vsCfg.get<Record<string, unknown>>('keys.insert', {}),
      },
    });

    return merged;
  };

  host = new VSCodeHost(
    ui,
    async () => {
      const next = await loadConfig();
      engine?.updateConfig(next);
      ui?.refreshDecorationsFromSettings();
    },
    () => !extensionEnabled,
  );
  if (cfg.get<boolean>('treeSitter.enabled', true)) {
    host.treeSitter = treeSitter;
  }

  const initialConfig = await loadConfig();
  engine = new HelixEngine(host, initialConfig);
  host.engine = engine;

  const syncContextAndTypeSub = () => {
    if (!engine) return;
    const isInsert = engine.mode === 'insert';
    const isNormal = engine.mode === 'normal';
    const isSelect = engine.mode === 'select';
    const activeModal = extensionEnabled && !isInsert;

    void vscode.commands.executeCommand('setContext', 'helix.disabled', !extensionEnabled);
    void vscode.commands.executeCommand('setContext', 'helix.insertMode', extensionEnabled && isInsert);
    void vscode.commands.executeCommand('setContext', 'helix.normalMode', extensionEnabled && isNormal);
    void vscode.commands.executeCommand('setContext', 'helix.selectMode', extensionEnabled && isSelect);
    void vscode.commands.executeCommand('setContext', 'helix.activeModal', activeModal);

    // Zero-latency Insert mode: detach `type` interception when in Insert mode (unless user mapped insert chords)
    const hasInsertBindings = Object.keys(engine.config.keys.insert).length > 0;
    const needTypeSub = activeModal || (extensionEnabled && isInsert && hasInsertBindings);

    if (needTypeSub && !typeSub) {
      typeSub = vscode.commands.registerCommand('type', (args: { text: string }) => {
        return enqueueKeyWork(async () => {
          if (!engine || !extensionEnabled) {
            await vscode.commands.executeCommand('default:type', args);
            return;
          }
          if (engine.mode === 'insert') {
            const consumed = await engine.handleKey(args.text);
            if (!consumed) {
              await vscode.commands.executeCommand('default:type', args);
            }
            syncContextAndTypeSub();
            return;
          }
          await engine.handleKey(args.text);
          syncContextAndTypeSub();
        });
      });
    } else if (!needTypeSub && typeSub) {
      typeSub.dispose();
      typeSub = undefined;
    }

    ui?.updateStatus(engine.getStatus(), !extensionEnabled);
    ui?.applyEditorAppearance(
      vscode.window.activeTextEditor,
      engine.mode,
      engine.config.lineNumber,
      !extensionEnabled,
    );
    ui?.updateCursorLineHighlight(vscode.window.activeTextEditor, !extensionEnabled);
    ui?.updateDiagnostics(vscode.window.activeTextEditor, !extensionEnabled);
    void ui?.applyActiveLineNumberColor(!extensionEnabled);

    menuController?.syncForMinorMode(extensionEnabled ? engine.minorMode : null, {
      enabled: extensionEnabled && engine.config.showWhichKey,
      delayMs: engine.config.whichKeyDelayMs,
      onKey: (key) => {
        void enqueueKeyWork(async () => {
          if (!engine || !extensionEnabled) return;
          await engine.handleKey(key);
          syncContextAndTypeSub();
        });
      },
      onCancel: () => {
        void enqueueKeyWork(async () => {
          if (!engine || !extensionEnabled) return;
          if (engine.minorMode !== null) {
            await engine.handleKey('Escape');
            syncContextAndTypeSub();
          }
        });
      },
    });
  };

  const syncFromEditor = (editor: vscode.TextEditor | undefined) => {
    if (!editor || !engine || !host || host.isInternalUpdate) return;
    const ranges: HelixRange[] = editor.selections.map((s) => ({
      anchor: editor.document.offsetAt(s.anchor),
      head: editor.document.offsetAt(s.active),
    }));
    engine.syncSelectionsFromHost(ranges, 0);
  };

  // === Commands ===
  context.subscriptions.push(
    ui,
    menuController,
    vscode.commands.registerCommand('helix.key', (args?: { key?: string }) => {
      return enqueueKeyWork(async () => {
        if (!engine || !extensionEnabled || !args?.key) return;
        await engine.handleKey(args.key);
        syncContextAndTypeSub();
      });
    }),

    vscode.commands.registerCommand('helix.enable', () => {
      extensionEnabled = true;
      syncFromEditor(vscode.window.activeTextEditor);
      syncContextAndTypeSub();
    }),

    vscode.commands.registerCommand('helix.disable', () => {
      extensionEnabled = false;
      syncContextAndTypeSub();
    }),

    vscode.commands.registerCommand('helix.toggle', () => {
      extensionEnabled = !extensionEnabled;
      if (extensionEnabled) syncFromEditor(vscode.window.activeTextEditor);
      syncContextAndTypeSub();
    }),

    vscode.commands.registerCommand('helix.reloadConfig', async () => {
      const next = await loadConfig();
      engine?.updateConfig(next);
      ui?.refreshDecorationsFromSettings();
      syncContextAndTypeSub();
      vscode.window.showInformationMessage('Helix: Configuration reloaded');
    }),

    vscode.commands.registerCommand('helix.openCommandPrompt', async () => {
      if (!engine) return;
      await engine.executeCommand('command_mode');
      syncContextAndTypeSub();
    }),

    vscode.commands.registerCommand('helix.insertRegister', async () => {
      if (!engine || !host) return;
      const populated = engine.registers.listPopulated();
      const quickItems = [
        { label: '"', description: 'Default register' },
        { label: '+', description: 'System clipboard' },
        { label: '%', description: 'Current file name' },
        { label: '#', description: 'Selection indices' },
        ...populated.map((p) => ({ label: p.name, description: p.preview })),
      ];
      const picked = await vscode.window.showQuickPick(quickItems, {
        title: 'Insert Register (Ctrl-r)',
        placeHolder: 'Choose register to insert at cursor...',
      });
      if (!picked) return;
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const clip = picked.label === '+' || picked.label === '*' ? await host.readClipboard() : undefined;
      const values = engine.registers.read(picked.label, {
        uri: host.getUri(),
        clipboard: clip,
      });
      if (values.length === 0) return;
      await editor.edit((builder) => {
        editor.selections.forEach((sel, idx) => {
          builder.replace(sel, values[idx % values.length] ?? '');
        });
      });
    }),

    vscode.commands.registerCommand('helix.showKeyHints', async () => {
      if (!engine) return;
      await openHelixCommandPalette(engine);
      syncContextAndTypeSub();
    }),

    // === Editor & Workspace Event Listeners ===
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      host?.trackActiveEditorChange(editor);
      if (editor) {
        if (cfg.get<boolean>('treeSitter.enabled', true)) {
          void treeSitter?.ensureLanguage(editor.document.languageId);
        }
        syncFromEditor(editor);
      }
      syncContextAndTypeSub();
    }),

    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor !== vscode.window.activeTextEditor || !engine || !host) return;
      // Ignore programmatic selection updates (e.kind === undefined) triggered by our own host,
      // which fire asynchronously AFTER setSelections() returns and would otherwise race held keys!
      const isExternalUserChange =
        e.kind === vscode.TextEditorSelectionChangeKind.Mouse ||
        (engine.mode === 'insert' && e.kind === vscode.TextEditorSelectionChangeKind.Keyboard) ||
        (e.kind === vscode.TextEditorSelectionChangeKind.Command && !host.isInternalUpdate);
      if (isExternalUserChange) {
        syncFromEditor(e.textEditor);
        ui?.updateSecondarySelections(e.textEditor, engine.selections.ranges, engine.selections.primaryIndex);
      }
      ui?.updateCursorLineHighlight(e.textEditor, !extensionEnabled);
      ui?.updateDiagnostics(e.textEditor, !extensionEnabled);
    }),

    vscode.languages.onDidChangeDiagnostics((e) => {
      const active = vscode.window.activeTextEditor;
      if (!active) return;
      if (e.uris.some((u) => u.toString() === active.document.uri.toString())) {
        ui?.updateDiagnostics(active, !extensionEnabled);
      }
    }),

    vscode.window.onDidChangeTextEditorVisibleRanges((e) => {
      if (e.textEditor === vscode.window.activeTextEditor) {
        ui?.updateDiagnostics(e.textEditor, !extensionEnabled);
      }
    }),

    vscode.workspace.onDidChangeTextDocument((e) => {
      host?.trackDocumentModified(e.document);
      treeSitter?.invalidate(e.document.uri.toString());
      // Record inserted text during Insert mode for `.` repeat!
      if (
        engine?.mode === 'insert' &&
        e.document === vscode.window.activeTextEditor?.document &&
        e.contentChanges.length > 0 &&
        !host?.isInternalUpdate
      ) {
        const primaryChange = e.contentChanges[0];
        if (primaryChange.text.length > 0) {
          engine.recordInsertedText(primaryChange.text);
        }
      }
    }),

    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('helix') || e.affectsConfiguration('workbench.colorTheme')) {
        const next = await loadConfig();
        engine?.updateConfig(next);
        ui?.refreshDecorationsFromSettings();
        syncContextAndTypeSub();
      }
    }),

    vscode.window.onDidChangeActiveColorTheme(() => {
      void ui?.applyActiveLineNumberColor(!extensionEnabled);
    }),
  );

  // Initial sync
  if (vscode.window.activeTextEditor) {
    host.trackActiveEditorChange(vscode.window.activeTextEditor);
    syncFromEditor(vscode.window.activeTextEditor);
  }
  syncContextAndTypeSub();
}

export function deactivate(): void {
  typeSub?.dispose();
  typeSub = undefined;
  menuController?.dispose();
  menuController = undefined;
  treeSitter?.dispose();
  treeSitter = undefined;
  ui?.dispose();
  ui = undefined;
}
