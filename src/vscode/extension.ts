import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DEFAULT_CONFIG, mergeUserConfig, parseHelixConfigToml, parseHelixLanguagesToml } from '../core/config';
import { HelixEngine } from '../core/engine';
import { HelixConfig, HelixRange } from '../core/types';
import { DEFAULT_WASM_BASE_URLS, TreeSitterManager } from '../treesitter/provider';
import { VSCodeHost } from './host';
import { HelixMenuController, openHelixCommandPalette } from './menus';
import { HelixTipsController } from './tips';
import { HelixUI } from './ui';

let extensionEnabled = true;
let inputSubs: vscode.Disposable | undefined;
let ui: HelixUI | undefined;
let menuController: HelixMenuController | undefined;
let tipsController: HelixTipsController | undefined;
let treeSitter: TreeSitterManager | undefined;
let engine: HelixEngine | undefined;
let host: VSCodeHost | undefined;
let syncedEditorUri: string | undefined;
let insertSelectionsDirty = false;
let keyQueue: Promise<void> = Promise.resolve();

function enqueueKeyWork(fn: () => Promise<void>): Promise<void> {
  keyQueue = keyQueue.then(fn, fn);
  return keyQueue;
}

function computeNewEndPosition(
  start: vscode.Position,
  insertedText: string,
): { row: number; column: number } {
  const lastNewline = insertedText.lastIndexOf('\n');
  if (lastNewline === -1) {
    return { row: start.line, column: start.character + insertedText.length };
  }
  let lines = 1;
  let idx = insertedText.indexOf('\n');
  while (idx !== -1 && idx < lastNewline) {
    lines++;
    idx = insertedText.indexOf('\n', idx + 1);
  }
  return {
    row: start.line + lines,
    column: insertedText.length - lastNewline - 1,
  };
}

function buildWasmDownloadUrls(cfg: vscode.WorkspaceConfiguration): string[] {
  const custom = cfg.get<string>('treeSitter.wasmBaseUrl', '').trim();
  return custom ? [custom, ...DEFAULT_WASM_BASE_URLS] : DEFAULT_WASM_BASE_URLS;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('helix');
  extensionEnabled = cfg.get<boolean>('enabled', true);
  let treeSitterEnabled = cfg.get<boolean>('treeSitter.enabled', true);
  let cachedExcludedWebviews = cfg
    .get<string[]>('excludedWebviews', ['claude', 'gemini', 'copilot', 'chat', 'vscode.markdown.editor'])
    .map((s) => s.toLowerCase());

  ui = new HelixUI();
  menuController = new HelixMenuController();

  // Initialize Tree-sitter WASM manager (runtime ships in dist/wasm; language grammars
  // download on-demand into globalStorageUri/wasm and cache permanently on disk!)
  const wasmCacheDir = path.join(context.globalStorageUri.fsPath, 'wasm');
  const wasmDirs = [
    path.join(context.extensionPath, 'dist', 'wasm'),
    path.join(context.extensionPath, 'node_modules', 'web-tree-sitter'),
    path.join(context.extensionPath, 'node_modules', 'tree-sitter-wasms', 'out'),
  ];
  treeSitter = new TreeSitterManager(wasmDirs, {
    cacheDir: wasmCacheDir,
    autoDownload: cfg.get<boolean>('treeSitter.autoDownload', true),
    downloadBaseUrls: buildWasmDownloadUrls(cfg),
  });
  if (treeSitterEnabled) {
    void treeSitter.init().then(() => {
      const lang = vscode.window.activeTextEditor?.document.languageId;
      if (lang) void treeSitter?.ensureLanguage(lang);
    });
  }

  const loadConfig = async (): Promise<HelixConfig> => {
    const vsCfg = vscode.workspace.getConfiguration('helix');
    let merged: HelixConfig = { ...DEFAULT_CONFIG };

    // 1. Load ~/.config/helix/config.toml & languages.toml if enabled and present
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
      const langTomlPath = path.join(path.dirname(tomlPath), 'languages.toml');
      if (fs.existsSync(langTomlPath)) {
        try {
          const rawLang = fs.readFileSync(langTomlPath, 'utf8');
          merged = mergeUserConfig(merged, { languages: parseHelixLanguagesToml(rawLang) });
        } catch (err) {
          console.warn('[helix-vscode] Failed to parse languages.toml:', err);
        }
      }
    }

    // 2. Apply VS Code settings overrides on top
    merged = mergeUserConfig(merged, {
      smartCaseSearch: vsCfg.get<boolean>('smartCaseSearch', merged.smartCaseSearch),
      wrapAroundSearch: vsCfg.get<boolean>('wrapAroundSearch', merged.wrapAroundSearch),
      useSystemClipboard: vsCfg.get<boolean>('useSystemClipboard', merged.useSystemClipboard),
      textWidth: vsCfg.get<number>('textWidth', merged.textWidth),
      lineNumber: vsCfg.get<'unchanged' | 'absolute' | 'relative'>('lineNumber', merged.lineNumber),
      showWhichKey: vsCfg.get<boolean>('showWhichKey', merged.showWhichKey),
      whichKeyDelayMs: vsCfg.get<number>('whichKeyDelayMs', merged.whichKeyDelayMs),
      insertChordTimeoutMs: vsCfg.get<number>(
        'insertChordTimeoutMs',
        merged.insertChordTimeoutMs ?? 250,
      ),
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
      ui?.applyConfigTomlOverrides(next);
      ui?.applyLanguageAndEditorConfig(vscode.window.activeTextEditor, next);
    },
    () => !extensionEnabled,
    (state) => {
      if (state === 'toggle') {
        tipsController?.toggleSidebarOpen();
      } else {
        tipsController?.setSidebarOpen(state);
      }
    },
  );
  if (treeSitterEnabled) {
    host.treeSitter = treeSitter;
  }

  const initialConfig = await loadConfig();
  engine = new HelixEngine(host, initialConfig);
  host.engine = engine;
  ui.applyConfigTomlOverrides(initialConfig);
  ui.applyLanguageAndEditorConfig(vscode.window.activeTextEditor, initialConfig);
  tipsController = new HelixTipsController(
    () => extensionEnabled,
    () => engine?.mode === 'insert',
    context.globalState,
  );

  const computeNonTextTabContext = (): {
    nonTextNav: boolean;
    markdownPreview: boolean;
  } => {
    if (!extensionEnabled) {
      return { nonTextNav: false, markdownPreview: false };
    }
    const activeTab = vscode.window.tabGroups.activeTabGroup?.activeTab;
    if (!activeTab) {
      // Empty editor group: allow Space f/b, Ctrl-w, etc.
      return { nonTextNav: true, markdownPreview: false };
    }
    const input = activeTab.input;
    // Standard text / diff tabs are handled by editorTextFocus
    if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputTextDiff) {
      return { nonTextNav: false, markdownPreview: false };
    }

    // POLICY: Never allow Helix editor mode in VS Code's rich Markdown Editor (`vscode.markdown.editor`).
    // Its closed EditContext webview causes severe lag and key-interception conflicts; leave it 100% native.
    if (input instanceof vscode.TabInputCustom && input.viewType === 'vscode.markdown.editor') {
      return { nonTextNav: false, markdownPreview: false };
    }

    const excluded = cachedExcludedWebviews;

    let viewType = '';
    if (input instanceof vscode.TabInputWebview) {
      viewType = input.viewType.toLowerCase();
    } else if (input instanceof vscode.TabInputCustom) {
      viewType = input.viewType.toLowerCase();
    } else if (input instanceof vscode.TabInputNotebook || input instanceof vscode.TabInputNotebookDiff) {
      viewType = input.notebookType.toLowerCase();
    }

    const label = activeTab.label.toLowerCase();
    const isExcluded = excluded.some((sub) => sub && (viewType.includes(sub) || label.includes(sub)));
    if (isExcluded) {
      return { nonTextNav: false, markdownPreview: false };
    }

    const isMarkdownPreview =
      viewType === 'vscode.markdown.preview.editor' ||
      viewType.includes('markdown.preview') ||
      viewType.includes('markdownpreview') ||
      (input instanceof vscode.TabInputWebview && label.startsWith('preview '));

    return { nonTextNav: true, markdownPreview: isMarkdownPreview };
  };

  const lastContextValues = new Map<string, boolean>();
  const setContextIfChanged = (key: string, value: boolean) => {
    if (lastContextValues.get(key) === value) return;
    lastContextValues.set(key, value);
    void vscode.commands.executeCommand('setContext', key, value);
  };

  let lastActiveTabSignature = '';
  const getActiveTabSignature = (): string => {
    const tab = vscode.window.tabGroups.activeTabGroup?.activeTab;
    if (!tab) return 'empty';
    const inp = tab.input;
    if (inp instanceof vscode.TabInputText) return `text:${inp.uri.toString()}`;
    if (inp instanceof vscode.TabInputTextDiff) return `diff:${inp.modified.toString()}`;
    if (inp instanceof vscode.TabInputCustom) return `custom:${inp.viewType}:${inp.uri.toString()}`;
    if (inp instanceof vscode.TabInputWebview) return `webview:${inp.viewType}:${tab.label}`;
    if (inp instanceof vscode.TabInputNotebook) return `nb:${inp.notebookType}:${inp.uri.toString()}`;
    return `other:${tab.label}`;
  };

  const syncContextAndTypeSub = () => {
    if (!engine) return;
    const { nonTextNav, markdownPreview } = computeNonTextTabContext();
    const isInsert = engine.mode === 'insert';
    const isNormal = engine.mode === 'normal';
    const isSelect = engine.mode === 'select';
    const activeModal = extensionEnabled && !isInsert;

    setContextIfChanged('helix.disabled', !extensionEnabled);
    setContextIfChanged('helix.insertMode', extensionEnabled && isInsert);
    setContextIfChanged('helix.normalMode', extensionEnabled && isNormal);
    setContextIfChanged('helix.selectMode', extensionEnabled && isSelect);
    setContextIfChanged('helix.activeModal', activeModal);
    setContextIfChanged('helix.nonTextNavigation', nonTextNav);
    setContextIfChanged('helix.markdownPreview', markdownPreview);

    // Keep text-input interception attached whenever a standard TextEditor is active (detaching
    // outside TextEditors, including `vscode.markdown.editor`). Keeping `type` registered during
    // Insert mode prevents the async IPC race where a fast `Esc` -> `o` inserts a literal `o`
    // before the Extension Host can re-register `type`.
    // In Normal/Select mode we also intercept `replacePreviousChar`, `compositionType`,
    // `compositionStart`, and `compositionEnd` — otherwise VS Code's NativeEditContext (VS Code 1.97+ /
    // VSCodium 1.143) desynchronizes on non-empty word selections (`w`/`b`/`e`) and fires
    // `replacePreviousChar({ text: "ww", replaceCharCnt: 1 })`, overwriting the selected word!
    const hasActiveTextEditor = Boolean(vscode.window.activeTextEditor);
    const needInputSubs = hasActiveTextEditor && extensionEnabled;

    const dispatchModalText = async (text: string): Promise<void> => {
      if (!engine || !text) return;
      ensureEditorSynced(vscode.window.activeTextEditor);
      for (const ch of text) {
        if (!engine || !extensionEnabled || engine.mode === 'insert') break;
        await engine.handleKey(ch);
      }
      syncContextAndTypeSub();
    };

    if (needInputSubs && !inputSubs) {
      const typeReg = vscode.commands.registerCommand('type', (args?: { text?: string }) => {
        return enqueueKeyWork(async () => {
          const text = args?.text ?? '';
          if (!engine || !extensionEnabled) {
            await vscode.commands.executeCommand('default:type', args);
            return;
          }
          if (engine.mode === 'insert') {
            if (Object.keys(engine.config.keys.insert).length === 0) {
              await vscode.commands.executeCommand('default:type', args);
              return;
            }
            ensureEditorSynced(vscode.window.activeTextEditor);
            const consumed = await engine.handleKey(text);
            if (!consumed) {
              await vscode.commands.executeCommand('default:type', args);
            }
            syncContextAndTypeSub();
            return;
          }
          await dispatchModalText(text);
        });
      });

      const replacePrevReg = vscode.commands.registerCommand(
        'replacePreviousChar',
        (args?: { text?: string; replaceCharCnt?: number }) => {
          return enqueueKeyWork(async () => {
            if (!engine || !extensionEnabled || engine.mode === 'insert') {
              await vscode.commands.executeCommand('default:replacePreviousChar', args);
              return;
            }
            const raw = args?.text ?? '';
            const replaced = Math.max(0, args?.replaceCharCnt ?? 0);
            const delta = replaced > 0 && raw.length > replaced ? raw.slice(replaced) : raw;
            await dispatchModalText(delta);
          });
        },
      );

      const compTypeReg = vscode.commands.registerCommand(
        'compositionType',
        (args?: {
          text?: string;
          replacePrevCharCnt?: number;
          replaceNextCharCnt?: number;
          positionDelta?: number;
        }) => {
          return enqueueKeyWork(async () => {
            if (!engine || !extensionEnabled || engine.mode === 'insert') {
              await vscode.commands.executeCommand('default:compositionType', args);
              return;
            }
            const raw = args?.text ?? '';
            const replaced = Math.max(0, args?.replacePrevCharCnt ?? 0);
            const delta = replaced > 0 && raw.length > replaced ? raw.slice(replaced) : raw;
            await dispatchModalText(delta);
          });
        },
      );

      const compStartReg = vscode.commands.registerCommand('compositionStart', () => {
        return enqueueKeyWork(async () => {
          if (!engine || !extensionEnabled || engine.mode === 'insert') {
            await vscode.commands.executeCommand('default:compositionStart');
          }
        });
      });

      const compEndReg = vscode.commands.registerCommand('compositionEnd', () => {
        return enqueueKeyWork(async () => {
          if (!engine || !extensionEnabled || engine.mode === 'insert') {
            await vscode.commands.executeCommand('default:compositionEnd');
          }
        });
      });

      inputSubs = vscode.Disposable.from(typeReg, replacePrevReg, compTypeReg, compStartReg, compEndReg);
    } else if (!needInputSubs && inputSubs) {
      inputSubs.dispose();
      inputSubs = undefined;
    }

    if (markdownPreview) {
      const previewStatus = {
        ...engine.getStatus(),
        mode: 'normal' as const,
      };
      ui?.updateStatus(previewStatus, !extensionEnabled);
    } else {
      ui?.updateStatus(engine.getStatus(), !extensionEnabled);
    }
    ui?.applyEditorAppearance(
      vscode.window.activeTextEditor,
      engine.mode,
      engine.config.lineNumber,
      !extensionEnabled,
    );
    ui?.updateCursorLineHighlight(vscode.window.activeTextEditor, !extensionEnabled);
    ui?.updateDiagnostics(vscode.window.activeTextEditor, !extensionEnabled);

    const whichKeyStyle = vscode.workspace
      .getConfiguration('helix')
      .get<'quickpick' | 'overlay'>('whichKeyStyle', 'quickpick');
    menuController?.syncForMinorMode(extensionEnabled ? engine.minorMode : null, {
      enabled: extensionEnabled && engine.config.showWhichKey,
      delayMs: engine.config.whichKeyDelayMs,
      style: whichKeyStyle,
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
          }
          syncContextAndTypeSub();
        });
      },
    });
  };

  const syncFromEditor = (editor: vscode.TextEditor | undefined) => {
    if (!editor || !engine || !host || host.isInternalUpdate) return;
    syncedEditorUri = editor.document.uri.toString();
    insertSelectionsDirty = false;
    const ranges: HelixRange[] = editor.selections.map((s) => ({
      anchor: editor.document.offsetAt(s.anchor),
      head: editor.document.offsetAt(s.active),
    }));
    engine.syncSelectionsFromHost(ranges, 0);
  };

  const ensureEditorSynced = (editor: vscode.TextEditor | undefined) => {
    if (!editor || !engine || !host) return;
    const uri = editor.document.uri.toString();
    if (uri !== syncedEditorUri || insertSelectionsDirty) {
      if (uri !== syncedEditorUri) {
        host.clearProgrammaticSnapshot();
      }
      syncFromEditor(editor);
    }
  };

  // === Commands ===
  context.subscriptions.push(
    ui,
    menuController,
    tipsController,
    vscode.commands.registerCommand('helix.key', (args?: { key?: string; sidebarOpen?: boolean }) => {
      return enqueueKeyWork(async () => {
        if (typeof args?.sidebarOpen === 'boolean') {
          tipsController?.setSidebarOpen(args.sidebarOpen);
        }
        if (!engine || !extensionEnabled || !args?.key) return;
        ensureEditorSynced(vscode.window.activeTextEditor);
        await engine.handleKey(args.key);
        syncContextAndTypeSub();
        if (args.key === 'Escape') {
          void Promise.resolve(vscode.commands.executeCommand('hideSuggestWidget')).catch(() => {});
          void Promise.resolve(vscode.commands.executeCommand('closeParameterHints')).catch(() => {});
          void Promise.resolve(vscode.commands.executeCommand('leaveSnippet')).catch(() => {});
          void Promise.resolve(vscode.commands.executeCommand('editor.action.inlineSuggest.hide')).catch(() => {});
        }
      });
    }),

    vscode.commands.registerCommand('helix.toggleSidebar', async (args?: { wasOpen?: boolean }) => {
      await vscode.commands.executeCommand('workbench.action.toggleSidebarVisibility');
      if (typeof args?.wasOpen === 'boolean') {
        tipsController?.setSidebarOpen(!args.wasOpen);
      } else {
        tipsController?.toggleSidebarOpen();
      }
    }),

    vscode.commands.registerCommand('helix.openExplorer', async () => {
      await vscode.commands.executeCommand('workbench.view.explorer');
      tipsController?.setSidebarOpen(true);
    }),

    vscode.commands.registerCommand('helix.enable', () => {
      extensionEnabled = true;
      syncFromEditor(vscode.window.activeTextEditor);
      syncContextAndTypeSub();
      void ui?.applyActiveLineNumberColor(false);
      void ui?.applySmoothCursor(false, context.globalState);
      void ui?.applyEditContextGuard(false, context.globalState);
      void ui?.applySelectionHighlightGuard(false, context.globalState);
      tipsController?.refreshFromConfig();
    }),

    vscode.commands.registerCommand('helix.disable', () => {
      extensionEnabled = false;
      syncContextAndTypeSub();
      void ui?.applyActiveLineNumberColor(true);
      void ui?.applySmoothCursor(true, context.globalState);
      void ui?.applyEditContextGuard(true, context.globalState);
      void ui?.applySelectionHighlightGuard(true, context.globalState);
      tipsController?.refreshFromConfig();
    }),

    vscode.commands.registerCommand('helix.toggle', () => {
      extensionEnabled = !extensionEnabled;
      if (extensionEnabled) syncFromEditor(vscode.window.activeTextEditor);
      syncContextAndTypeSub();
      void ui?.applyActiveLineNumberColor(!extensionEnabled);
      void ui?.applySmoothCursor(!extensionEnabled, context.globalState);
      void ui?.applyEditContextGuard(!extensionEnabled, context.globalState);
      void ui?.applySelectionHighlightGuard(!extensionEnabled, context.globalState);
      tipsController?.refreshFromConfig();
    }),

    vscode.commands.registerCommand('helix.reloadConfig', async () => {
      const next = await loadConfig();
      engine?.updateConfig(next);
      ui?.refreshDecorationsFromSettings();
      syncContextAndTypeSub();
      void ui?.applyActiveLineNumberColor(!extensionEnabled);
      void ui?.applySmoothCursor(!extensionEnabled, context.globalState);
      void ui?.applyEditContextGuard(!extensionEnabled, context.globalState);
      void ui?.applySelectionHighlightGuard(!extensionEnabled, context.globalState);
      vscode.window.showInformationMessage('Helix: Configuration reloaded');
    }),

    vscode.commands.registerCommand('helix.openCommandPrompt', async () => {
      if (!engine) return;
      ensureEditorSynced(vscode.window.activeTextEditor);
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
      ensureEditorSynced(vscode.window.activeTextEditor);
      await openHelixCommandPalette(engine);
      syncContextAndTypeSub();
    }),

    vscode.commands.registerCommand('helix.showNextTip', () => {
      tipsController?.showNext(true);
    }),

    vscode.commands.registerCommand('helix.dismissLearningHint', () => {
      tipsController?.dismiss(true);
    }),

    vscode.commands.registerCommand('helix.masterCurrentTip', async () => {
      const ok = await tipsController?.masterCurrentTip();
      if (ok) {
        vscode.window.showInformationMessage('Helix: Tip marked as mastered (will not be shown again)');
      }
    }),

    vscode.commands.registerCommand('helix.resetMasteredTips', async () => {
      await tipsController?.resetMasteredTips();
      vscode.window.showInformationMessage('Helix: Mastered learning tips reset');
    }),

    vscode.commands.registerCommand('helix.toggleLearningHints', async () => {
      const vsCfg = vscode.workspace.getConfiguration('helix');
      const next = !vsCfg.get<boolean>('learningHints.enabled', true);
      await vsCfg.update('learningHints.enabled', next, vscode.ConfigurationTarget.Global);
      tipsController?.refreshFromConfig();
      vscode.window.showInformationMessage(`Helix: Learning hints ${next ? 'enabled' : 'disabled'}`);
    }),

    vscode.commands.registerCommand('helix.toggleSmoothCursor', async () => {
      const vsCfg = vscode.workspace.getConfiguration('helix');
      const next = !vsCfg.get<boolean>('smoothCursor', true);
      await vsCfg.update('smoothCursor', next, vscode.ConfigurationTarget.Global);
      ui?.refreshDecorationsFromSettings();
      await ui?.applySmoothCursor(!extensionEnabled, context.globalState);
      vscode.window.showInformationMessage(`Helix: Smooth cursor ${next ? 'enabled' : 'disabled'}`);
    }),

    vscode.commands.registerCommand('helix.clearGrammarCache', () => {
      const removed = treeSitter?.clearDiskCache() ?? 0;
      vscode.window.showInformationMessage(
        removed > 0
          ? `Helix: Cleared ${removed} cached Tree-sitter grammar file(s)`
          : 'Helix: Tree-sitter grammar cache is already empty',
      );
    }),

    // === Editor & Workspace Event Listeners ===
    vscode.window.tabGroups.onDidChangeTabs(() => {
      const sig = getActiveTabSignature();
      if (sig === lastActiveTabSignature) return;
      lastActiveTabSignature = sig;
      syncContextAndTypeSub();
    }),

    vscode.window.tabGroups.onDidChangeTabGroups(() => {
      const sig = getActiveTabSignature();
      if (sig === lastActiveTabSignature) return;
      lastActiveTabSignature = sig;
      syncContextAndTypeSub();
    }),

    vscode.window.onDidChangeActiveTextEditor((editor) => {
      host?.trackActiveEditorChange(editor);
      host?.clearProgrammaticSnapshot();
      if (editor) {
        if (treeSitterEnabled) {
          void treeSitter?.ensureLanguage(editor.document.languageId);
        }
        syncFromEditor(editor);
      } else {
        syncedEditorUri = undefined;
        insertSelectionsDirty = false;
      }
      syncContextAndTypeSub();
      tipsController?.rerender();
    }),

    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor !== vscode.window.activeTextEditor || !engine || !host) return;
      const uri = e.textEditor.document.uri.toString();
      // Ignore exact async echoes of our own setSelections() call — setSelections() already
      // synchronously updated secondary selections, cursor-line highlight, and diagnostics!
      if (host.isInternalUpdate || host.isProgrammaticSelectionEcho(uri, e.selections)) {
        return;
      }
      // Zero-overhead single-cursor Insert mode typing: defer full-document sync and engine
      // selection normalization until Insert mode exits or a Helix command runs.
      if (engine.mode === 'insert' && e.selections.length === 1 && engine.selections.length === 1) {
        insertSelectionsDirty = true;
        ui?.updateCursorLineHighlight(e.textEditor, !extensionEnabled);
        ui?.updateDiagnostics(e.textEditor, !extensionEnabled);
        return;
      }
      syncFromEditor(e.textEditor);
      ui?.updateSecondarySelections(e.textEditor, engine.selections.ranges, engine.selections.primaryIndex);
      ui?.updateCursorLineHighlight(e.textEditor, !extensionEnabled);
      ui?.updateDiagnostics(e.textEditor, !extensionEnabled);
    }),

    vscode.languages.onDidChangeDiagnostics((e) => {
      const active = vscode.window.activeTextEditor;
      const activeUri = active?.document.uri.toString();
      let activeAffected = false;
      for (const u of e.uris) {
        const str = u.toString();
        ui?.invalidateDiagnosticsForUri(str);
        if (str === activeUri) activeAffected = true;
      }
      if (active && activeAffected) {
        ui?.updateDiagnostics(active, !extensionEnabled);
      }
    }),

    vscode.workspace.onDidCloseTextDocument((doc) => {
      const uri = doc.uri.toString();
      treeSitter?.evict(uri);
      ui?.invalidateDiagnosticsForUri(uri);
    }),

    vscode.window.onDidChangeTextEditorVisibleRanges((e) => {
      if (e.textEditor === vscode.window.activeTextEditor) {
        ui?.updateDiagnostics(e.textEditor, !extensionEnabled);
        tipsController?.rerender();
      }
    }),

    vscode.window.tabGroups.onDidChangeTabGroups(() => {
      tipsController?.rerender();
    }),

    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!vscode.window.activeTextEditor && e.document.languageId === 'markdown') return;
      host?.trackDocumentModified(e.document);
      const uri = e.document.uri.toString();
      if (treeSitter?.hasCachedTree(uri) && e.contentChanges.length > 0) {
        if (e.contentChanges.length > 32) {
          treeSitter.evict(uri);
        } else {
          for (const change of e.contentChanges) {
            treeSitter.applyEdit(uri, {
              startIndex: change.rangeOffset,
              oldEndIndex: change.rangeOffset + change.rangeLength,
              newEndIndex: change.rangeOffset + change.text.length,
              startPosition: { row: change.range.start.line, column: change.range.start.character },
              oldEndPosition: { row: change.range.end.line, column: change.range.end.character },
              newEndPosition: computeNewEndPosition(change.range.start, change.text),
            });
          }
        }
      }
      // Record inserted/deleted text during Insert mode for multi-cursor `.` repeat!
      if (
        engine?.mode === 'insert' &&
        e.document === vscode.window.activeTextEditor?.document &&
        e.contentChanges.length > 0 &&
        !host?.isInternalUpdate
      ) {
        const primaryChange = e.contentChanges[0];
        if (primaryChange.rangeLength > 0 || primaryChange.text.length > 0) {
          engine.recordInsertChange(primaryChange.rangeLength, primaryChange.text);
        }
      }
    }),

    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('editor.minimap.enabled')) {
        tipsController?.refreshFromConfig();
      }
      if (e.affectsConfiguration('helix') || e.affectsConfiguration('workbench.colorTheme')) {
        const freshCfg = vscode.workspace.getConfiguration('helix');
        treeSitterEnabled = freshCfg.get<boolean>('treeSitter.enabled', true);
        cachedExcludedWebviews = freshCfg
          .get<string[]>('excludedWebviews', ['claude', 'gemini', 'copilot', 'chat', 'vscode.markdown.editor'])
          .map((s) => s.toLowerCase());
        treeSitter?.updateOptions({
          autoDownload: freshCfg.get<boolean>('treeSitter.autoDownload', true),
          downloadBaseUrls: buildWasmDownloadUrls(freshCfg),
        });
        if (host) {
          host.treeSitter = treeSitterEnabled ? treeSitter : undefined;
        }
        const next = await loadConfig();
        engine?.updateConfig(next);
        ui?.refreshDecorationsFromSettings();
        syncContextAndTypeSub();
        void ui?.applyActiveLineNumberColor(!extensionEnabled);
        void ui?.applySmoothCursor(!extensionEnabled, context.globalState);
        void ui?.applyEditContextGuard(!extensionEnabled, context.globalState);
        void ui?.applySelectionHighlightGuard(!extensionEnabled, context.globalState);
        tipsController?.refreshFromConfig();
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
  lastActiveTabSignature = getActiveTabSignature();
  syncContextAndTypeSub();
  void ui?.applyActiveLineNumberColor(!extensionEnabled);
  void ui?.applySmoothCursor(!extensionEnabled, context.globalState);
  void ui?.applyEditContextGuard(!extensionEnabled, context.globalState);
  void ui?.applySelectionHighlightGuard(!extensionEnabled, context.globalState);
}

export function deactivate(): void {
  inputSubs?.dispose();
  inputSubs = undefined;
  menuController?.dispose();
  menuController = undefined;
  tipsController?.dispose();
  tipsController = undefined;
  treeSitter?.dispose();
  treeSitter = undefined;
  ui?.dispose();
  ui = undefined;
}
