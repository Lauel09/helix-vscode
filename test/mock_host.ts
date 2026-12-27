import { TextDocumentModel } from '../src/core/document';
import { HelixEngine } from '../src/core/engine';
import { rangeFrom, rangeTo } from '../src/core/selection';
import {
  HelixConfig,
  HelixRange,
  HostBridge,
  JumpLabelTarget,
  PromptRequest,
  ShellResult,
  TextEdit,
  TreeSitterBridge,
  ViewportInfo,
} from '../src/core/types';

export class MockHost implements HostBridge {
  doc: TextDocumentModel;
  uri: string;
  languageId: string;
  selections: HelixRange[] = [{ anchor: 0, head: 1 }];
  primaryIndex = 0;
  clipboard = '';
  promptQueue: (string | undefined)[] = [];
  executedHostCommands: { command: string; args?: Record<string, unknown> }[] = [];
  openedLocations: { uri: string; ranges: HelixRange[]; primaryIndex: number }[] = [];
  shellHandler?: (command: string, stdin?: string) => ShellResult;
  treeSitter?: TreeSitterBridge;
  viewport: ViewportInfo = { topLine: 0, bottomLine: 20, height: 21 };
  tabSize = 2;
  insertSpaces = true;
  eol: '\n' | '\r\n' = '\n';
  flashed: { start: number; end: number }[][] = [];
  visualMoveHandler?: (ranges: HelixRange[], primaryIndex: number, delta: -1 | 1, count: number) => number[] | null;
  activeJumpLabels: JumpLabelTarget[] = [];
  jumpLabelPrefix = '';
  diagnosticsByLine = new Map<number, string[]>();

  constructor(initialText: string, uri = 'file:///test.ts', languageId = 'typescript') {
    this.doc = new TextDocumentModel(initialText);
    this.uri = uri;
    this.languageId = languageId;
    this.selections = initialText.length > 0 ? [{ anchor: 0, head: 1 }] : [{ anchor: 0, head: 0 }];
  }

  getUri(): string {
    return this.uri;
  }
  getLanguageId(): string {
    return this.languageId;
  }
  getText(): string {
    return this.doc.text;
  }
  getEol(): '\n' | '\r\n' {
    return this.eol;
  }
  getTabSize(): number {
    return this.tabSize;
  }
  getInsertSpaces(): boolean {
    return this.insertSpaces;
  }
  getViewport(): ViewportInfo {
    return this.viewport;
  }

  applyEdits(edits: TextEdit[]): boolean {
    this.doc.applyEdits(edits);
    return true;
  }

  setSelections(ranges: HelixRange[], primaryIndex: number): void {
    this.selections = ranges;
    this.primaryIndex = primaryIndex;
  }

  revealOffset(): void {
    // no-op
  }

  scrollLines(): void {
    // no-op
  }

  flashRanges(ranges: { start: number; end: number }[]): void {
    this.flashed.push(ranges);
  }

  moveVisualLines(
    ranges: HelixRange[],
    primaryIndex: number,
    delta: -1 | 1,
    count: number,
  ): number[] | null {
    return this.visualMoveHandler ? this.visualMoveHandler(ranges, primaryIndex, delta, count) : null;
  }

  showJumpLabels(targets: JumpLabelTarget[], typedPrefix: string): void {
    this.activeJumpLabels = targets;
    this.jumpLabelPrefix = typedPrefix;
  }

  clearJumpLabels(): void {
    this.activeJumpLabels = [];
    this.jumpLabelPrefix = '';
  }

  readClipboard(): string {
    return this.clipboard;
  }

  writeClipboard(text: string): void {
    this.clipboard = text;
  }

  openPrompt(_request: PromptRequest): string | undefined {
    return this.promptQueue.shift();
  }

  runShell(command: string, stdin?: string): ShellResult {
    if (this.shellHandler) {
      return this.shellHandler(command, stdin);
    }
    return { stdout: stdin ?? '', stderr: '', exitCode: 0 };
  }

  getDiagnosticsAtOffset(offset: number): string[] {
    const line = this.doc.positionAt(offset).line;
    return this.diagnosticsByLine.get(line) ?? [];
  }

  executeHostCommand(command: string, args?: Record<string, unknown>): void {
    this.executedHostCommands.push({ command, args });
  }

  openLocation(uri: string, ranges: HelixRange[], primaryIndex: number): void {
    this.openedLocations.push({ uri, ranges, primaryIndex });
    this.uri = uri;
    this.selections = ranges;
    this.primaryIndex = primaryIndex;
  }

  getSelectedTexts(): string[] {
    return this.selections.map((r) => this.doc.slice(rangeFrom(r), rangeTo(r)));
  }

  getPrimarySelectedText(): string {
    const r = this.selections[this.primaryIndex] ?? this.selections[0];
    return this.doc.slice(rangeFrom(r), rangeTo(r));
  }
}

export function createTestHarness(
  text: string,
  options?: {
    uri?: string;
    languageId?: string;
    config?: Partial<HelixConfig>;
    treeSitter?: TreeSitterBridge;
    now?: () => number;
  },
): { host: MockHost; engine: HelixEngine; keys: (...seq: string[]) => Promise<void> } {
  const host = new MockHost(text, options?.uri, options?.languageId);
  if (options?.treeSitter) {
    host.treeSitter = options.treeSitter;
  }
  const engine = new HelixEngine(host, options?.config, options?.now);
  engine.syncSelectionsFromHost(host.selections, 0);

  const keys = async (...seq: string[]) => {
    for (const k of seq) {
      await engine.handleKey(k);
    }
  };

  return { host, engine, keys };
}
