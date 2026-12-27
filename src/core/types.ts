/**
 * Core types for the decoupled Helix modal editor engine.
 * Zero dependency on `vscode` so the entire engine is fast and 100% unit-testable.
 */

export type BaseMode = 'normal' | 'insert' | 'select';

export type MinorMode =
  | null
  | 'goto'
  | 'match'
  | 'space'
  | 'view'
  | 'view_sticky'
  | 'window'
  | 'unimpaired_prev'
  | 'unimpaired_next'
  | 'register'
  | 'replace_char'
  | 'find_next'
  | 'find_prev'
  | 'till_next'
  | 'till_prev'
  | 'surround_add'
  | 'surround_delete'
  | 'surround_replace_from'
  | 'surround_replace_to'
  | 'textobject_inner'
  | 'textobject_around'
  | 'window_move'
  | 'goto_word'
  | 'debug'
  | 'git_hunk'
  | 'insert_register';

export interface Position {
  line: number; // 0-based
  character: number; // 0-based UTF-16 code unit offset in line
}

/**
 * Half-open directional selection range in document offsets, matching `helix-core::Range`.
 * - Forward: anchor <= head, covers [anchor, head). Block cursor is at `head - 1` (if non-empty).
 * - Backward: head < anchor, covers [head, anchor). Block cursor is at `head`.
 * - Caret (Insert mode or EOF): anchor === head.
 */
export interface HelixRange {
  anchor: number;
  head: number;
  /** Remembered preferred column for vertical j/k motion (Helix horiz_bar / sticky column) */
  stickyColumn?: number;
}

export interface TextEdit {
  start: number;
  end: number;
  newText: string;
}

export interface SearchMatch {
  start: number;
  end: number;
}

export type PromptKind =
  | 'command'
  | 'search_forward'
  | 'search_backward'
  | 'select_regex'
  | 'split_regex'
  | 'keep_matching'
  | 'remove_matching'
  | 'shell_pipe'
  | 'shell_pipe_to'
  | 'shell_insert_output'
  | 'shell_append_output'
  | 'shell_keep_pipe';

export interface PromptRequest {
  kind: PromptKind;
  prefix: string;
  placeholder: string;
  initialValue?: string;
}

export interface StatusInfo {
  mode: BaseMode;
  minorMode: MinorMode;
  count: number | null;
  selectedRegister: string | null;
  pendingKeys: string[];
  recordingMacro: string | null;
  selectionCount: number;
  primarySelectionIndex: number;
  message: string | null;
  messageSeverity: 'info' | 'warning' | 'error';
  hints: KeyHint[];
}

export interface KeyHint {
  key: string;
  label: string;
  command?: string;
}

export interface JumpEntry {
  uri: string;
  ranges: HelixRange[];
  primaryIndex: number;
  linePreview?: string;
}

export interface SyntaxNodeRange {
  start: number;
  end: number;
  type: string;
}

export type TextObjectKind =
  | 'function'
  | 'class'
  | 'parameter'
  | 'comment'
  | 'test'
  | 'entry';

export interface TreeSitterBridge {
  /** Expand selection to parent syntax node (Alt-o) */
  expandSelection(uri: string, languageId: string, text: string, start: number, end: number): SyntaxNodeRange | null;
  /** Shrink selection to first child syntax node (Alt-i) */
  shrinkSelection(uri: string, languageId: string, text: string, start: number, end: number): SyntaxNodeRange | null;
  /** Previous sibling syntax node (Alt-p) */
  prevSibling(uri: string, languageId: string, text: string, start: number, end: number): SyntaxNodeRange | null;
  /** Next sibling syntax node (Alt-n) */
  nextSibling(uri: string, languageId: string, text: string, start: number, end: number): SyntaxNodeRange | null;
  /** Select all sibling syntax nodes (Alt-a) */
  allSiblings(uri: string, languageId: string, text: string, start: number, end: number): SyntaxNodeRange[] | null;
  /** Select all children syntax nodes (Alt-I) */
  allChildren(uri: string, languageId: string, text: string, start: number, end: number): SyntaxNodeRange[] | null;
  /** Select inner or around a syntax textobject (mif/maf, mic/mac, mia/maa, mit/mat, etc.) */
  getTextObject(
    uri: string,
    languageId: string,
    text: string,
    offset: number,
    kind: TextObjectKind,
    inner: boolean,
  ): SyntaxNodeRange | null;
  /** Find next or previous textobject for unimpaired ]f/[f, ]c/[c, ]a/[a, ]t/[t */
  findAdjacentTextObject(
    uri: string,
    languageId: string,
    text: string,
    offset: number,
    kind: TextObjectKind,
    direction: 'next' | 'prev',
  ): SyntaxNodeRange | null;
}

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  cancelled?: boolean;
}

export interface ShellRunOptions {
  onChunk?: (chunk: string) => void;
  streamToOutput?: boolean;
  label?: string;
}

export interface ViewportInfo {
  topLine: number;
  bottomLine: number;
  height: number;
}

export interface JumpLabelTarget {
  label: string;
  start: number;
  end: number;
}

/**
 * Host bridge implemented by the VS Code adapter (and mocked in unit tests).
 */
export interface HostBridge {
  getUri(): string;
  getLanguageId(): string;
  getText(): string;
  /** Optional monotonic document version for zero-copy document sync */
  getVersion?(): number;
  getEol(): '\n' | '\r\n';
  getTabSize(): number;
  getInsertSpaces(): boolean;
  getViewport(): ViewportInfo;

  applyEdits(edits: TextEdit[]): Promise<boolean> | boolean;
  setSelections(ranges: HelixRange[], primaryIndex: number): void;
  revealOffset(offset: number, align?: 'default' | 'center' | 'top' | 'bottom'): void;
  scrollLines(delta: number): void;
  flashRanges(ranges: { start: number; end: number }[]): void;

  readClipboard(): Promise<string> | string;
  writeClipboard(text: string): Promise<void> | void;

  /** Trigger a prompt (command line, search, regex select/split/filter, shell) */
  openPrompt(request: PromptRequest): Promise<string | undefined> | string | undefined;

  /** Execute a shell command with optional stdin and streaming/cancellation options */
  runShell(command: string, stdin?: string, options?: ShellRunOptions): Promise<ShellResult> | ShellResult;

  /** Return diagnostic messages at the given document offset (for `:yank-diagnostic`) */
  getDiagnosticsAtOffset?(offset: number): string[];

  /** Execute host/VS Code/LSP/workbench command */
  executeHostCommand(command: string, args?: Record<string, unknown>): Promise<void> | void;

  /** Navigate to another URI & ranges (for jumplist cross-file jumps) */
  openLocation(uri: string, ranges: HelixRange[], primaryIndex: number): Promise<void> | void;

  /** Optional Tree-sitter provider */
  treeSitter?: TreeSitterBridge;

  /** Move cursors vertically by soft-wrapped visual lines; return null to fall back to logical lines. */
  moveVisualLines?(
    ranges: HelixRange[],
    primaryIndex: number,
    delta: -1 | 1,
    count: number,
  ): Promise<number[] | null> | number[] | null;

  /** Display 2-char `gw` jump labels in the active editor viewport. */
  showJumpLabels?(targets: JumpLabelTarget[], typedPrefix: string): void;

  /** Clear `gw` jump labels from the active editor. */
  clearJumpLabels?(): void;

  /** Optional notification callback */
  onStateChange?(status: StatusInfo): void;
}

export interface LanguageOverrideConfig {
  name: string;
  scope?: string;
  fileTypes?: string[];
  tabWidth?: number;
  indentUnit?: string;
  textWidth?: number;
  autoFormat?: boolean;
  commentToken?: string;
  softWrap?: {
    enable?: boolean;
    maxWrap?: number;
    wrapAtTextWidth?: boolean;
  };
  rulers?: number[];
}

export interface HelixConfig {
  smartCaseSearch: boolean;
  wrapAroundSearch: boolean;
  useSystemClipboard: boolean;
  textWidth: number;
  lineNumber: 'unchanged' | 'absolute' | 'relative';
  showWhichKey: boolean;
  whichKeyDelayMs: number;
  /** Timeout in milliseconds for multi-key Insert mode chords (0 disables timeout). */
  insertChordTimeoutMs?: number;
  shell: string[];
  autoPairs: Record<string, string>;
  cursorShape?: {
    normal?: string;
    insert?: string;
    select?: string;
  };
  softWrap?: {
    enable?: boolean;
    maxWrap?: number;
    wrapAtTextWidth?: boolean;
  };
  whitespace?: {
    render?: 'none' | 'all' | 'boundary' | 'selection' | 'trailing';
  };
  indentGuides?: {
    render?: boolean;
    character?: string;
    skipLevels?: number;
  };
  inlineDiagnostics?: {
    cursorLine?: 'disable' | 'hint' | 'info' | 'warning' | 'error';
    otherLines?: 'disable' | 'hint' | 'info' | 'warning' | 'error';
  };
  statusline?: {
    left?: string[];
    center?: string[];
    right?: string[];
    separator?: string;
  };
  languages?: Record<string, LanguageOverrideConfig>;
  keys: {
    normal: Record<string, unknown>;
    select: Record<string, unknown>;
    insert: Record<string, unknown>;
  };
}
