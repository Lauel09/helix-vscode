import { parseCommandLine } from './commands';
import { DEFAULT_CONFIG, mergeUserConfig, resolveLanguageConfig } from './config';
import { TextDocumentModel } from './document';
import { DocumentHistoryManager, parseTimeSpec } from './history';
import {
  alignSelections,
  copySelectionOnLine,
  deleteSelections,
  enterInsertPositions,
  incrementOrDecrement,
  indentSelections,
  joinLines,
  openNewLine,
  pasteValues,
  reflowSelections,
  replaceWithChar,
  replaceWithYanked,
  rotateSelectionContents,
  sortSelections,
  toggleLineComments,
  transformCase,
  trimSelections,
  yankSelections,
} from './edits';
import { Jumplist, makeJumpEntry } from './jumplist';
import { computeWordJumpLabels } from './jump_labels';
import {
  DEBUG_MAP,
  getHintsForMinorMode,
  GIT_HUNK_MAP,
  GOTO_MAP,
  KeyBindingTarget,
  KeymapNode,
  MATCH_MAP,
  NORMAL_DEFAULTS,
  SPACE_MAP,
  UNIMPAIRED_NEXT_MAP,
  UNIMPAIRED_PREV_MAP,
  VIEW_MAP,
  WINDOW_MAP,
  WINDOW_MOVE_MAP,
} from './keymap';
import { MacroManager } from './macros';
import {
  extendLineBelow,
  extendToLineBounds,
  findCharMotion,
  gotoColumn,
  gotoFirstNonWhitespace,
  gotoLastLine,
  gotoLineEnd,
  gotoLineNumber,
  gotoLineStart,
  gotoParagraph,
  gotoViewportLine,
  moveCharHorizontal,
  moveSubWordMotion,
  moveVertical,
  moveWordMotion,
  selectAll,
  shrinkToLineBounds,
} from './motions';
import { RegisterStore } from './registers';
import {
  buildSelectionSearchPattern,
  filterSelectionsByRegex,
  searchNextOrPrev,
  selectRegexInSelections,
  splitSelectionsOnNewline,
  splitSelectionsOnRegex,
} from './search';
import {
  collapseRange,
  ensureForward,
  flipRange,
  pointRange,
  putCursor,
  rangeCursor,
  rangeFrom,
  rangeTo,
  SelectionSet,
} from './selection';
import { matchBrackets, surroundAdd, surroundDelete, surroundReplace } from './surround';
import { selectTextObject } from './textobjects';
import {
  BaseMode,
  HelixConfig,
  HelixRange,
  HostBridge,
  JumpLabelTarget,
  MinorMode,
  StatusInfo,
  TextEdit,
  TextObjectKind,
} from './types';

interface LastMotion {
  kind: 'find_next' | 'find_prev' | 'till_next' | 'till_prev';
  char: string;
}

interface InsertOp {
  kind: 'insert' | 'backspace';
  text?: string;
  count?: number;
}

interface LastRepeatable {
  kind: 'command' | 'insert_session';
  command?: string;
  arg?: string;
  count?: number;
  insertPrefixCommand?: string;
  insertedText?: string;
  insertOps?: InsertOp[];
}

export class HelixEngine {
  mode: BaseMode = 'normal';
  minorMode: MinorMode = null;
  selections: SelectionSet = new SelectionSet([{ anchor: 0, head: 0 }], 0);
  readonly registers = new RegisterStore();
  readonly jumplist = new Jumplist();
  readonly macros = new MacroManager();
  readonly history = new DocumentHistoryManager();
  config: HelixConfig;

  private countDigits = '';
  private selectedRegister: string | null = null;
  private surroundReplaceFromChar: string | null = null;
  private jumpLabelTargets: JumpLabelTarget[] = [];
  private jumpLabelPrefix = '';
  private customChordNode: KeymapNode | null = null;
  private insertChordState: {
    node: KeymapNode;
    typedPrefix: string;
    uri: string;
    expectedHeads: number[];
    lastKeyAt: number;
  } | null = null;
  private pendingKeys: string[] = [];
  private lastMotion: LastMotion | null = null;
  private lastRepeatable: LastRepeatable | null = null;
  private activeInsertSession: { prefixCommand: string; text: string; ops: InsertOp[] } | null = null;
  private lastSearchDirection: 'next' | 'prev' = 'next';
  private lastClipboardSyncText: string | null = null;
  private lastClipboardSyncValues: string[] | null = null;
  private message: string | null = null;
  private messageSeverity: 'info' | 'warning' | 'error' = 'info';

  private docCache = new TextDocumentModel('');
  private docCacheUri = '';
  private docCacheVersion = Number.NaN;

  constructor(
    private readonly host: HostBridge,
    config: Partial<HelixConfig> = {},
    private readonly now: () => number = () => Date.now(),
  ) {
    this.config = mergeUserConfig(DEFAULT_CONFIG, config);
    this.syncDocument();
  }

  updateConfig(config: Partial<HelixConfig>): void {
    this.config = mergeUserConfig(DEFAULT_CONFIG, config);
    this.emitState();
  }

  /** Sync engine's selections from external editor changes (e.g., mouse click or tab switch). */
  syncSelectionsFromHost(ranges: HelixRange[], primaryIndex = 0): void {
    const doc = this.syncDocument();
    const ensureBlock = this.mode !== 'insert';
    this.selections = new SelectionSet(ranges, primaryIndex).normalize(doc, ensureBlock);
    this.emitState();
  }

  /** Record typed text during Insert mode for `.` (`repeat_last_insert`). */
  recordInsertedText(text: string): void {
    this.recordInsertChange(0, text);
  }

  /** Record a full insert-mode change (deletions + insertions) for multi-cursor `.` repeat. */
  recordInsertChange(deletedLength: number, insertedText: string): void {
    if (this.mode !== 'insert' || !this.activeInsertSession) return;
    if (deletedLength > 0) {
      this.activeInsertSession.ops.push({ kind: 'backspace', count: deletedLength });
      this.activeInsertSession.text = this.activeInsertSession.text.slice(
        0,
        Math.max(0, this.activeInsertSession.text.length - deletedLength),
      );
    }
    if (insertedText.length > 0) {
      const last = this.activeInsertSession.ops[this.activeInsertSession.ops.length - 1];
      if (last && last.kind === 'insert') {
        last.text = (last.text ?? '') + insertedText;
      } else {
        this.activeInsertSession.ops.push({ kind: 'insert', text: insertedText });
      }
      this.activeInsertSession.text += insertedText;
    }
  }

  private getInsertRegisterHints(): { key: string; label: string }[] {
    const doc = this.syncDocument();
    const candidateRegs = ['"', '+', '/', '%', '#', '.'];
    for (const r of this.registers.listNamedRegisters()) {
      if (!candidateRegs.includes(r)) candidateRegs.push(r);
    }
    const hints: { key: string; label: string }[] = [];
    for (const reg of candidateRegs) {
      const vals = this.registers.read(reg, {
        uri: this.host.getUri(),
        doc,
        selections: this.selections,
      });
      const first = vals[0];
      if (first !== undefined && first.length > 0) {
        const preview = first.replace(/\r?\n/g, '↵').slice(0, 24);
        hints.push({ key: reg, label: `"${preview}${first.length > 24 ? '…' : ''}"` });
      }
    }
    if (hints.length === 0) {
      hints.push({ key: '"', label: 'default register' }, { key: '+', label: 'clipboard' });
    }
    return hints;
  }

  getStatus(): StatusInfo {
    return {
      mode: this.mode,
      minorMode: this.minorMode,
      count: this.countDigits.length > 0 ? parseInt(this.countDigits, 10) : null,
      selectedRegister: this.selectedRegister,
      pendingKeys: [...this.pendingKeys],
      recordingMacro: this.macros.activeRegister,
      selectionCount: this.selections.length,
      primarySelectionIndex: this.selections.primaryIndex,
      message: this.message,
      messageSeverity: this.messageSeverity,
      hints:
        this.minorMode === 'insert_register'
          ? this.getInsertRegisterHints()
          : getHintsForMinorMode(this.minorMode),
    };
  }

  private emitState(): void {
    this.host.onStateChange?.(this.getStatus());
  }

  private setMessage(msg: string | null, severity: 'info' | 'warning' | 'error' = 'info'): void {
    this.message = msg;
    this.messageSeverity = severity;
  }

  private syncDocument(): TextDocumentModel {
    const version = this.host.getVersion?.();
    if (version !== undefined) {
      const uri = this.host.getUri();
      if (uri === this.docCacheUri && version === this.docCacheVersion) {
        return this.docCache;
      }
      this.docCacheUri = uri;
      this.docCacheVersion = version;
    }
    this.docCache.setText(this.host.getText());
    return this.docCache;
  }

  private resolveCount(defaultVal = 1): number {
    if (!this.countDigits) return defaultVal;
    const n = parseInt(this.countDigits, 10);
    return Number.isFinite(n) && n > 0 ? n : defaultVal;
  }

  private hasExplicitCount(): boolean {
    return this.countDigits.length > 0;
  }

  private consumeCountAndRegister(): { count: number; explicitCount: boolean; register: string } {
    const explicitCount = this.hasExplicitCount();
    const count = this.resolveCount(1);
    const register = this.selectedRegister ?? '"';
    this.countDigits = '';
    this.selectedRegister = null;
    return { count, explicitCount, register };
  }

  private clearPending(): void {
    if (this.jumpLabelTargets.length > 0 || this.minorMode === 'goto_word') {
      this.jumpLabelTargets = [];
      this.jumpLabelPrefix = '';
      this.host.clearJumpLabels?.();
    }
    this.minorMode = null;
    this.countDigits = '';
    this.selectedRegister = null;
    this.surroundReplaceFromChar = null;
    this.customChordNode = null;
    this.insertChordState = null;
    this.pendingKeys = [];
  }

  private commitSelections(next: SelectionSet, revealPrimary = true): void {
    this.selections = next;
    this.host.setSelections(next.ranges, next.primaryIndex);
    if (revealPrimary) {
      const doc = this.syncDocument();
      this.host.revealOffset(rangeCursor(next.primary, doc), 'default');
    }
  }

  private saveJumpCheckpoint(): void {
    const doc = this.syncDocument();
    const primaryLine = doc.positionAt(rangeCursor(this.selections.primary, doc)).line;
    this.jumplist.push(
      makeJumpEntry(
        this.host.getUri(),
        this.selections.ranges,
        this.selections.primaryIndex,
        `${primaryLine + 1}: ${doc.lineText(primaryLine).trim().slice(0, 60)}`,
      ),
    );
  }

  /**
   * Main entry point for every keystroke in Normal, Select, or Insert mode (special keys).
   */
  async handleKey(key: string): Promise<boolean> {
    this.setMessage(null);

    // Record key into active macro (except the `Q` toggle itself)
    const isMacroToggle =
      this.mode !== 'insert' &&
      this.minorMode === null &&
      this.customChordNode === null &&
      key === 'Q';
    if (this.macros.isRecording && !isMacroToggle) {
      this.macros.recordKey(key);
    }

    // 1. Escape handling across ALL modes
    if (key === 'Escape') {
      return this.handleEscape();
    }

    // 2. Insert mode: check user insert keybindings (e.g. `jk` -> normal_mode)
    if (this.mode === 'insert') {
      return this.handleInsertKey(key);
    }

    // 3. Active minor modes that consume the next raw character
    if (this.minorMode !== null) {
      await this.handleMinorModeKey(key);
      this.emitState();
      return true;
    }

    // 4. Active user-defined chord prefix
    if (this.customChordNode !== null) {
      const target = this.customChordNode[key];
      this.customChordNode = null;
      this.pendingKeys = [];
      if (target) {
        await this.executeBindingTarget(target);
      }
      this.emitState();
      return true;
    }

    // 5. Numeric count prefix (`1`-`9` starts count, `0`-`9` continues count)
    if (/^[0-9]$/.test(key) && (this.countDigits.length > 0 || key !== '0')) {
      this.countDigits += key;
      this.emitState();
      return true;
    }

    // 6. Lookup in user overrides first (mode-specific), then default Helix keymap
    const modeOverrides =
      this.mode === 'select'
        ? (this.config.keys.select as KeymapNode)
        : (this.config.keys.normal as KeymapNode);
    const override = modeOverrides?.[key];
    if (override !== undefined) {
      await this.executeBindingTarget(override);
      this.emitState();
      return true;
    }

    const defaultTarget = NORMAL_DEFAULTS[key];
    if (defaultTarget !== undefined) {
      await this.executeBindingTarget(defaultTarget);
      this.emitState();
      return true;
    }

    // Unrecognized key resets count/pending
    this.clearPending();
    this.emitState();
    return false;
  }

  private handleEscape(): boolean {
    if (this.mode === 'insert') {
      if (this.activeInsertSession) {
        this.lastRepeatable = {
          kind: 'insert_session',
          insertPrefixCommand: this.activeInsertSession.prefixCommand,
          insertedText: this.activeInsertSession.text,
          insertOps: [...this.activeInsertSession.ops],
        };
        this.activeInsertSession = null;
      }
      this.mode = 'normal';
      this.clearPending();
      const doc = this.syncDocument();
      // Move caret back to a 1-char block cursor in Normal mode
      const next = this.selections.map((r) => {
        const pos = Math.min(r.head, doc.length);
        return pointRange(pos, doc);
      }, doc, true);
      this.commitSelections(next, false);
      this.history.record(this.host.getUri(), doc.text, this.selections.ranges, this.selections.primaryIndex);
      this.emitState();
      return true;
    }

    if (this.minorMode !== null || this.customChordNode !== null || this.countDigits.length > 0 || this.selectedRegister !== null) {
      this.clearPending();
      this.emitState();
      return true;
    }

    if (this.mode === 'select') {
      this.mode = 'normal';
      this.emitState();
      return true;
    }

    this.emitState();
    return true;
  }

  private async handleInsertKey(key: string): Promise<boolean> {
    // Handle `Ctrl-r <reg>` live register insertion inside Insert mode
    if (this.minorMode === 'insert_register') {
      this.minorMode = null;
      this.insertChordState = null;
      this.pendingKeys = [];
      if (key.length === 1) {
        const vals = await this.readRegister(key);
        if (vals.length > 0) {
          const doc = this.syncDocument();
          const edits: TextEdit[] = [];
          const nextRanges: HelixRange[] = [];
          let shift = 0;
          for (let i = 0; i < this.selections.ranges.length; i++) {
            const r = this.selections.ranges[i];
            const from = rangeFrom(r);
            const to = rangeTo(r);
            const text = vals[i] ?? vals[vals.length - 1] ?? '';
            edits.push({ start: from, end: to, newText: text });
            const pos = from + shift + text.length;
            shift += text.length - (to - from);
            nextRanges.push({ anchor: pos, head: pos });
          }
          await this.applyOutcome(
            { edits, nextSelections: new SelectionSet(nextRanges, this.selections.primaryIndex) },
            false,
          );
          this.recordInsertChange(0, vals[0] ?? '');
          this.setMessage(`Inserted register "${key}"`);
        } else {
          this.setMessage(`Register "${key}" is empty`, 'warning');
        }
      }
      this.emitState();
      return true;
    }

    if (key === 'C-r') {
      this.insertChordState = null;
      this.minorMode = 'insert_register';
      this.pendingKeys = ['C-r'];
      this.emitState();
      return true;
    }

    // Auto-pairs: backspace pair deletion & close-char skip
    const pairs = this.config.autoPairs;
    if (pairs && Object.keys(pairs).length > 0) {
      const doc = this.syncDocument();
      const allCarets = this.selections.ranges.every((r) => r.anchor === r.head);

      if (key === 'Backspace' && allCarets) {
        const allInsidePair = this.selections.ranges.every((r) => {
          if (r.head <= 0 || r.head >= doc.length) return false;
          const prev = doc.charAt(r.head - 1);
          const next = doc.charAt(r.head);
          return pairs[prev] === next;
        });
        if (allInsidePair) {
          const edits: TextEdit[] = [];
          const nextRanges: HelixRange[] = [];
          let shift = 0;
          for (const r of this.selections.ranges) {
            edits.push({ start: r.head - 1, end: r.head + 1, newText: '' });
            const pos = r.head - 1 + shift;
            shift -= 2;
            nextRanges.push({ anchor: pos, head: pos });
          }
          await this.applyOutcome(
            { edits, nextSelections: new SelectionSet(nextRanges, this.selections.primaryIndex) },
            false,
          );
          this.insertChordState = null;
          this.recordInsertChange(1, '');
          this.emitState();
          return true;
        }
      }

      if (key.length === 1 && allCarets) {
        const closingChars = new Set(Object.values(pairs));
        if (closingChars.has(key)) {
          const allBeforeClose = this.selections.ranges.every(
            (r) => r.head < doc.length && doc.charAt(r.head) === key,
          );
          if (allBeforeClose) {
            this.insertChordState = null;
            const nextRanges = this.selections.ranges.map((r) => ({
              anchor: r.head + 1,
              head: r.head + 1,
            }));
            this.commitSelections(new SelectionSet(nextRanges, this.selections.primaryIndex), false);
            this.emitState();
            return true;
          }
        }
      }
    }

    const chordDoc = this.syncDocument();
    const insertOverrides = this.config.keys.insert as KeymapNode;
    const timeoutMs = this.config.insertChordTimeoutMs ?? 250;

    // 1. Validate an existing Insert-mode chord state.
    let state = this.insertChordState;
    if (state) {
      if (timeoutMs > 0 && this.now() - state.lastKeyAt > timeoutMs) {
        this.insertChordState = null;
        this.pendingKeys = [];
        state = null;
      } else if (state.typedPrefix.length > 0) {
        const prefixLen = state.typedPrefix.length;
        const valid =
          this.host.getUri() === state.uri &&
          this.selections.ranges.length === state.expectedHeads.length &&
          this.selections.ranges.every(
            (r, i) =>
              r.anchor === r.head &&
              r.head === state!.expectedHeads[i] &&
              r.head >= prefixLen &&
              chordDoc.slice(r.head - prefixLen, r.head) === state!.typedPrefix,
          );
        if (!valid) {
          this.insertChordState = null;
          this.pendingKeys = [];
          state = null;
        }
      }
    }

    // 2. Continue an active chord when the key matches the current node.
    if (state) {
      const nextTarget = state.node[key];
      if (nextTarget !== undefined) {
        if (this.isNestedKeymapTarget(nextTarget)) {
          if (key.length === 1) {
            const heads = await this.insertChordPrefixText(key);
            state.typedPrefix += key;
            state.expectedHeads = heads;
          }
          state.node = nextTarget;
          state.lastKeyAt = this.now();
          this.pendingKeys.push(key);
          this.emitState();
          return true;
        }
        // Leaf target: remove the inserted prefix and run the target binding.
        this.insertChordState = null;
        this.pendingKeys = [];
        if (state.typedPrefix.length > 0) {
          await this.deleteInsertChordPrefix(state.typedPrefix.length);
          this.rollbackInsertSessionTail(state.typedPrefix);
        }
        await this.executeBindingTarget(nextTarget);
        this.emitState();
        return true;
      }
      // Key does not extend the active chord: drop state and fall through so the
      // already-inserted prefix stays in the buffer and the key can start a new chord.
      this.insertChordState = null;
      this.pendingKeys = [];
    }

    // 3. Top-level Insert-mode binding for this key.
    const target = insertOverrides?.[key];
    if (target !== undefined) {
      if (this.isNestedKeymapTarget(target)) {
        if (key.length === 1) {
          const heads = await this.insertChordPrefixText(key);
          this.insertChordState = {
            node: target,
            typedPrefix: key,
            uri: this.host.getUri(),
            expectedHeads: heads,
            lastKeyAt: this.now(),
          };
        } else {
          const currentHeads = this.selections.ranges.map((r) => r.head);
          this.insertChordState = {
            node: target,
            typedPrefix: '',
            uri: this.host.getUri(),
            expectedHeads: currentHeads,
            lastKeyAt: this.now(),
          };
        }
        this.pendingKeys = [key];
        this.emitState();
        return true;
      }
      await this.executeBindingTarget(target);
      this.emitState();
      return true;
    }

    return false;
  }

  private isNestedKeymapTarget(target: KeyBindingTarget | undefined): target is KeymapNode {
    return typeof target === 'object' && target !== null && !Array.isArray(target);
  }

  private async insertChordPrefixText(text: string): Promise<number[]> {
    const edits: TextEdit[] = [];
    const nextRanges: HelixRange[] = [];
    let shift = 0;
    for (const r of this.selections.ranges) {
      const from = rangeFrom(r);
      const to = rangeTo(r);
      edits.push({ start: from, end: to, newText: text });
      const newPos = from + shift + text.length;
      shift += text.length - (to - from);
      nextRanges.push({ anchor: newPos, head: newPos });
    }
    await this.host.applyEdits(edits);
    const afterDoc = this.syncDocument();
    const normalized = new SelectionSet(nextRanges, this.selections.primaryIndex).normalize(afterDoc, false);
    this.commitSelections(normalized, false);
    this.recordInsertChange(0, text);
    return normalized.ranges.map((r) => r.head);
  }

  private async deleteInsertChordPrefix(length: number): Promise<void> {
    const edits: TextEdit[] = [];
    const nextRanges: HelixRange[] = [];
    let shift = 0;
    for (const r of this.selections.ranges) {
      const start = Math.max(0, r.head - length);
      const removed = r.head - start;
      edits.push({ start, end: r.head, newText: '' });
      const newPos = start + shift;
      shift -= removed;
      nextRanges.push({ anchor: newPos, head: newPos });
    }
    await this.host.applyEdits(edits);
    const afterDoc = this.syncDocument();
    const normalized = new SelectionSet(nextRanges, this.selections.primaryIndex).normalize(afterDoc, false);
    this.commitSelections(normalized, false);
  }

  private rollbackInsertSessionTail(typedPrefix: string): void {
    const session = this.activeInsertSession;
    if (!session || typedPrefix.length === 0) return;
    const remaining = typedPrefix.length;
    const ops = session.ops;
    const last = ops[ops.length - 1];
    if (last && last.kind === 'insert' && last.text !== undefined && last.text.endsWith(typedPrefix)) {
      if (last.text.length === typedPrefix.length) {
        ops.pop();
      } else {
        last.text = last.text.slice(0, last.text.length - remaining);
      }
      if (session.text.endsWith(typedPrefix)) {
        session.text = session.text.slice(0, session.text.length - remaining);
      }
      return;
    }
    let left = remaining;
    while (left > 0 && ops.length > 0) {
      const op = ops[ops.length - 1];
      if (op.kind !== 'insert' || !op.text) break;
      if (op.text.length <= left) {
        left -= op.text.length;
        ops.pop();
      } else {
        op.text = op.text.slice(0, op.text.length - left);
        left = 0;
      }
    }
    if (left < remaining) {
      const removed = remaining - left;
      session.text = session.text.length >= removed ? session.text.slice(0, session.text.length - removed) : '';
    }
  }

  private async executeBindingTarget(target: KeyBindingTarget): Promise<void> {
    if (typeof target === 'string') {
      await this.executeCommand(target);
    } else if (Array.isArray(target)) {
      for (const cmd of target) {
        await this.executeCommand(cmd);
      }
    } else if (target && typeof target === 'object') {
      this.customChordNode = target;
    }
  }

  private async handleMinorModeKey(key: string): Promise<void> {
    const doc = this.syncDocument();
    const minor = this.minorMode;
    const extend = this.mode === 'select';

    // Raw character-consuming minor modes
    if (minor === 'goto_word') {
      if (key === 'Backspace') {
        if (this.jumpLabelPrefix.length > 0) {
          this.jumpLabelPrefix = this.jumpLabelPrefix.slice(0, -1);
          this.pendingKeys = ['g', 'w', ...(this.jumpLabelPrefix ? [this.jumpLabelPrefix] : [])];
          const remaining = this.jumpLabelTargets.filter((t) => t.label.startsWith(this.jumpLabelPrefix));
          this.host.showJumpLabels?.(remaining, this.jumpLabelPrefix);
        } else {
          this.clearPending();
        }
        return;
      }
      if (key.length === 1) {
        this.jumpLabelPrefix += key.toLowerCase();
        const matches = this.jumpLabelTargets.filter((t) => t.label.startsWith(this.jumpLabelPrefix));
        if (matches.length === 1 && matches[0].label === this.jumpLabelPrefix) {
          const target = matches[0];
          this.clearPending();
          this.saveJumpCheckpoint();
          if (extend) {
            this.commitSelections(
              this.selections.map((r) => putCursor(r, target.start, true, doc, undefined), doc),
            );
          } else {
            this.commitSelections(SelectionSet.single(pointRange(target.start, doc)));
          }
          return;
        }
        if (matches.length === 0) {
          this.clearPending();
          this.setMessage('No matching jump label', 'warning');
          return;
        }
        this.pendingKeys = ['g', 'w', this.jumpLabelPrefix];
        this.host.showJumpLabels?.(matches, this.jumpLabelPrefix);
        return;
      }
      this.clearPending();
      return;
    }

    if (minor === 'register') {
      this.minorMode = null;
      this.pendingKeys = [];
      if (key.length === 1) {
        this.selectedRegister = key;
        this.setMessage(`Selected register "${key}"`);
      }
      return;
    }

    if (minor === 'replace_char') {
      this.minorMode = null;
      this.pendingKeys = [];
      this.consumeCountAndRegister();
      if (key.length === 1 || key === 'Enter') {
        const ch = key === 'Enter' ? '\n' : key;
        const outcome = replaceWithChar(this.selections, doc, ch);
        await this.applyOutcome(outcome);
        this.lastRepeatable = { kind: 'command', command: 'replace', arg: ch };
      }
      return;
    }

    if (minor === 'find_next' || minor === 'find_prev' || minor === 'till_next' || minor === 'till_prev') {
      this.minorMode = null;
      this.pendingKeys = [];
      const { count } = this.consumeCountAndRegister();
      const ch = key === 'Enter' ? '\n' : key;
      if (ch.length === 1) {
        this.lastMotion = { kind: minor, char: ch };
        const dir = minor === 'find_next' || minor === 'till_next' ? 'next' : 'prev';
        const till = minor === 'till_next' || minor === 'till_prev';
        this.commitSelections(findCharMotion(this.selections, doc, ch, dir, till, count, extend));
      }
      return;
    }

    if (minor === 'surround_add') {
      this.minorMode = null;
      this.pendingKeys = [];
      this.consumeCountAndRegister();
      if (key.length === 1) {
        const outcome = surroundAdd(this.selections, doc, key);
        await this.applyOutcome(outcome);
      }
      return;
    }

    if (minor === 'surround_delete') {
      this.minorMode = null;
      this.pendingKeys = [];
      const { count } = this.consumeCountAndRegister();
      if (key.length === 1) {
        const outcome = surroundDelete(this.selections, doc, key, count);
        await this.applyOutcome(outcome);
      }
      return;
    }

    if (minor === 'surround_replace_from') {
      if (key.length === 1) {
        this.surroundReplaceFromChar = key;
        this.minorMode = 'surround_replace_to';
        this.pendingKeys.push(key);
      } else {
        this.clearPending();
      }
      return;
    }

    if (minor === 'surround_replace_to') {
      const fromChar = this.surroundReplaceFromChar ?? 'm';
      this.surroundReplaceFromChar = null;
      this.minorMode = null;
      this.pendingKeys = [];
      const { count } = this.consumeCountAndRegister();
      if (key.length === 1) {
        const outcome = surroundReplace(this.selections, doc, fromChar, key, count);
        await this.applyOutcome(outcome);
      }
      return;
    }

    if (minor === 'textobject_inner' || minor === 'textobject_around') {
      const inner = minor === 'textobject_inner';
      this.minorMode = null;
      this.pendingKeys = [];
      const { count } = this.consumeCountAndRegister();
      if (key.length === 1) {
        const next = selectTextObject(this.selections, doc, key, inner, count, {
          uri: this.host.getUri(),
          languageId: this.host.getLanguageId(),
          treeSitter: this.host.treeSitter,
        });
        this.commitSelections(next);
      }
      return;
    }

    // Lookup tables for structured minor modes
    const sticky = minor === 'view_sticky';
    const tableMap: Partial<Record<Exclude<MinorMode, null>, Record<string, { command: string; label: string }>>> = {
      goto: GOTO_MAP,
      match: MATCH_MAP,
      space: SPACE_MAP,
      view: VIEW_MAP,
      view_sticky: VIEW_MAP,
      window: WINDOW_MAP,
      window_move: WINDOW_MOVE_MAP,
      unimpaired_next: UNIMPAIRED_NEXT_MAP,
      unimpaired_prev: UNIMPAIRED_PREV_MAP,
      debug: DEBUG_MAP,
      git_hunk: GIT_HUNK_MAP,
    };

    const table = minor ? tableMap[minor] : undefined;
    const entry = table?.[key];

    if (!sticky) {
      this.minorMode = null;
      this.pendingKeys = [];
    }

    if (entry) {
      await this.executeCommand(entry.command);
    } else if (sticky) {
      // Unknown key in sticky view mode exits sticky view mode
      this.clearPending();
    } else {
      this.countDigits = '';
      this.selectedRegister = null;
    }
  }

  /**
   * Execute any named Helix static command (`docs.helix-editor.com/keymap.html`).
   */
  async executeCommand(cmd: string): Promise<void> {
    if (cmd === 'no_op' || cmd === 'noop') {
      this.consumeCountAndRegister();
      return;
    }

    // Handle `:typable-command` remapping syntax from Helix config.toml!
    if (cmd.startsWith(':')) {
      this.consumeCountAndRegister();
      await this.executeCommandLine(cmd.slice(1));
      return;
    }

    const doc = this.syncDocument();
    const extend = this.mode === 'select';

    // Mode entry / minor mode entry commands (preserve count/register!)
    switch (cmd) {
      case 'normal_mode':
        this.handleEscape();
        return;
      case 'select_mode':
        this.mode = this.mode === 'select' ? 'normal' : 'select';
        return;
      case 'goto_mode':
        this.minorMode = 'goto';
        this.pendingKeys = ['g'];
        return;
      case 'match_mode':
        this.minorMode = 'match';
        this.pendingKeys = ['m'];
        return;
      case 'space_mode':
        this.minorMode = 'space';
        this.pendingKeys = ['Space'];
        return;
      case 'view_mode':
        this.minorMode = 'view';
        this.pendingKeys = ['z'];
        return;
      case 'sticky_view_mode':
        this.minorMode = 'view_sticky';
        this.pendingKeys = ['Z'];
        return;
      case 'window_mode':
        this.minorMode = 'window';
        this.pendingKeys = ['C-w'];
        return;
      case 'window_move_mode':
        this.minorMode = 'window_move';
        this.pendingKeys = ['C-w', 'm'];
        return;
      case 'debug_mode':
        this.minorMode = 'debug';
        this.pendingKeys = ['Space', 'G'];
        return;
      case 'git_hunk_mode':
        this.minorMode = 'git_hunk';
        this.pendingKeys = ['Space', 'H'];
        return;
      case 'unimpaired_prev_mode':
        this.minorMode = 'unimpaired_prev';
        this.pendingKeys = ['['];
        return;
      case 'unimpaired_next_mode':
        this.minorMode = 'unimpaired_next';
        this.pendingKeys = [']'];
        return;
      case 'select_register':
        this.minorMode = 'register';
        this.pendingKeys = ['"'];
        return;
      case 'replace':
        this.minorMode = 'replace_char';
        this.pendingKeys = ['r'];
        return;
      case 'find_next_char':
        this.minorMode = 'find_next';
        this.pendingKeys = ['f'];
        return;
      case 'find_prev_char':
        this.minorMode = 'find_prev';
        this.pendingKeys = ['F'];
        return;
      case 'find_till_char':
        this.minorMode = 'till_next';
        this.pendingKeys = ['t'];
        return;
      case 'till_prev_char':
        this.minorMode = 'till_prev';
        this.pendingKeys = ['T'];
        return;
      case 'surround_add_mode':
        this.minorMode = 'surround_add';
        this.pendingKeys = ['m', 's'];
        return;
      case 'surround_delete_mode':
        this.minorMode = 'surround_delete';
        this.pendingKeys = ['m', 'd'];
        return;
      case 'surround_replace_mode':
        this.minorMode = 'surround_replace_from';
        this.pendingKeys = ['m', 'r'];
        return;
      case 'select_textobject_inner_mode':
        this.minorMode = 'textobject_inner';
        this.pendingKeys = ['m', 'i'];
        return;
      case 'select_textobject_around_mode':
        this.minorMode = 'textobject_around';
        this.pendingKeys = ['m', 'a'];
        return;
    }

    const { count, explicitCount, register } = this.consumeCountAndRegister();

    switch (cmd) {
      // === Basic Motions ===
      case 'move_char_left':
        this.commitSelections(moveCharHorizontal(this.selections, doc, -1, count, extend));
        return;
      case 'move_char_right':
        this.commitSelections(moveCharHorizontal(this.selections, doc, 1, count, extend));
        return;
      case 'move_visual_line_down': {
        const visualOffsets = await this.host.moveVisualLines?.(
          this.selections.ranges,
          this.selections.primaryIndex,
          1,
          count,
        );
        if (visualOffsets && visualOffsets.length === this.selections.ranges.length) {
          this.commitSelections(
            this.selections.map((r, i) => putCursor(r, visualOffsets[i], extend, doc, undefined), doc),
          );
          return;
        }
        this.commitSelections(moveVertical(this.selections, doc, 1, count, extend));
        return;
      }
      case 'move_line_down':
        this.commitSelections(moveVertical(this.selections, doc, 1, count, extend));
        return;
      case 'move_visual_line_up': {
        const visualOffsets = await this.host.moveVisualLines?.(
          this.selections.ranges,
          this.selections.primaryIndex,
          -1,
          count,
        );
        if (visualOffsets && visualOffsets.length === this.selections.ranges.length) {
          this.commitSelections(
            this.selections.map((r, i) => putCursor(r, visualOffsets[i], extend, doc, undefined), doc),
          );
          return;
        }
        this.commitSelections(moveVertical(this.selections, doc, -1, count, extend));
        return;
      }
      case 'move_line_up':
        this.commitSelections(moveVertical(this.selections, doc, -1, count, extend));
        return;
      case 'goto_word': {
        const targets = computeWordJumpLabels(doc, this.host.getViewport());
        if (targets.length === 0) {
          this.setMessage('No words in viewport', 'warning');
          return;
        }
        this.minorMode = 'goto_word';
        this.pendingKeys = ['g', 'w'];
        this.jumpLabelTargets = targets;
        this.jumpLabelPrefix = '';
        this.host.showJumpLabels?.(targets, '');
        return;
      }

      // === Word & Subword Motions ===
      case 'move_next_word_start':
        this.commitSelections(moveWordMotion(this.selections, doc, 'next_start', false, count, extend));
        return;
      case 'move_prev_word_start':
        this.commitSelections(moveWordMotion(this.selections, doc, 'prev_start', false, count, extend));
        return;
      case 'move_next_word_end':
        this.commitSelections(moveWordMotion(this.selections, doc, 'next_end', false, count, extend));
        return;
      case 'move_next_long_word_start':
        this.commitSelections(moveWordMotion(this.selections, doc, 'next_start', true, count, extend));
        return;
      case 'move_prev_long_word_start':
        this.commitSelections(moveWordMotion(this.selections, doc, 'prev_start', true, count, extend));
        return;
      case 'move_next_long_word_end':
        this.commitSelections(moveWordMotion(this.selections, doc, 'next_end', true, count, extend));
        return;
      case 'move_next_sub_word_start':
        this.commitSelections(moveSubWordMotion(this.selections, doc, 'next_start', count, extend));
        return;
      case 'move_prev_sub_word_start':
        this.commitSelections(moveSubWordMotion(this.selections, doc, 'prev_start', count, extend));
        return;
      case 'move_next_sub_word_end':
        this.commitSelections(moveSubWordMotion(this.selections, doc, 'next_end', count, extend));
        return;

      case 'repeat_last_motion': {
        if (!this.lastMotion) return;
        const dir = this.lastMotion.kind === 'find_next' || this.lastMotion.kind === 'till_next' ? 'next' : 'prev';
        const till = this.lastMotion.kind === 'till_next' || this.lastMotion.kind === 'till_prev';
        this.commitSelections(findCharMotion(this.selections, doc, this.lastMotion.char, dir, till, count, extend));
        return;
      }

      // === Goto Motions ===
      case 'goto_line_start':
        this.commitSelections(gotoLineStart(this.selections, doc, extend));
        return;
      case 'goto_first_nonwhitespace':
        this.commitSelections(gotoFirstNonWhitespace(this.selections, doc, extend));
        return;
      case 'goto_line_end':
        this.commitSelections(gotoLineEnd(this.selections, doc, extend, false));
        return;
      case 'goto_file_start':
        this.saveJumpCheckpoint();
        this.commitSelections(gotoLineNumber(this.selections, doc, explicitCount ? count : 1, extend));
        return;
      case 'goto_line':
        if (explicitCount) {
          this.saveJumpCheckpoint();
          this.commitSelections(gotoLineNumber(this.selections, doc, count, extend));
        } else {
          this.saveJumpCheckpoint();
          this.commitSelections(gotoLastLine(this.selections, doc, extend));
        }
        return;
      case 'goto_last_line':
        this.saveJumpCheckpoint();
        this.commitSelections(gotoLastLine(this.selections, doc, extend));
        return;
      case 'goto_file_end':
        this.saveJumpCheckpoint();
        this.commitSelections(
          extend
            ? this.selections.map((r) => putCursor(r, doc.length, true, doc), doc)
            : SelectionSet.single(pointRange(doc.length, doc)),
        );
        return;
      case 'goto_column':
        this.commitSelections(gotoColumn(this.selections, doc, count, extend));
        return;
      case 'goto_window_top':
        this.commitSelections(gotoViewportLine(this.selections, doc, this.host.getViewport(), 'top', extend));
        return;
      case 'goto_window_center':
        this.commitSelections(gotoViewportLine(this.selections, doc, this.host.getViewport(), 'center', extend));
        return;
      case 'goto_window_bottom':
        this.commitSelections(gotoViewportLine(this.selections, doc, this.host.getViewport(), 'bottom', extend));
        return;
      case 'goto_next_paragraph':
        this.commitSelections(gotoParagraph(this.selections, doc, 'next', count, extend));
        return;
      case 'goto_prev_paragraph':
        this.commitSelections(gotoParagraph(this.selections, doc, 'prev', count, extend));
        return;

      // === Page & View Scrolling ===
      case 'page_up': {
        const vp = this.host.getViewport();
        const delta = Math.max(1, vp.height - 2) * count;
        this.commitSelections(moveVertical(this.selections, doc, -1, delta, extend));
        return;
      }
      case 'page_down': {
        const vp = this.host.getViewport();
        const delta = Math.max(1, vp.height - 2) * count;
        this.commitSelections(moveVertical(this.selections, doc, 1, delta, extend));
        return;
      }
      case 'page_cursor_half_up': {
        const vp = this.host.getViewport();
        const delta = Math.max(1, Math.floor(vp.height / 2)) * count;
        this.commitSelections(moveVertical(this.selections, doc, -1, delta, extend));
        return;
      }
      case 'page_cursor_half_down': {
        const vp = this.host.getViewport();
        const delta = Math.max(1, Math.floor(vp.height / 2)) * count;
        this.commitSelections(moveVertical(this.selections, doc, 1, delta, extend));
        return;
      }
      case 'align_view_center':
      case 'align_view_middle':
        this.host.revealOffset(rangeCursor(this.selections.primary, doc), 'center');
        return;
      case 'align_view_top':
        this.host.revealOffset(rangeCursor(this.selections.primary, doc), 'top');
        return;
      case 'align_view_bottom':
        this.host.revealOffset(rangeCursor(this.selections.primary, doc), 'bottom');
        return;
      case 'scroll_down':
        this.host.scrollLines(count);
        return;
      case 'scroll_up':
        this.host.scrollLines(-count);
        return;

      // === Jumplist ===
      case 'save_selection':
        this.saveJumpCheckpoint();
        this.setMessage('Saved selection to jumplist');
        return;
      case 'jump_backward': {
        const primaryLine = doc.positionAt(rangeCursor(this.selections.primary, doc)).line;
        const currentEntry = makeJumpEntry(
          this.host.getUri(),
          this.selections.ranges,
          this.selections.primaryIndex,
          `${primaryLine + 1}: ${doc.lineText(primaryLine).trim().slice(0, 60)}`,
        );
        const entry = this.jumplist.backward(count, currentEntry);
        if (entry) {
          if (entry.uri === this.host.getUri()) {
            this.commitSelections(new SelectionSet(entry.ranges, entry.primaryIndex).normalize(doc));
          } else {
            await this.host.openLocation(entry.uri, entry.ranges, entry.primaryIndex);
          }
        }
        return;
      }
      case 'jump_forward': {
        const entry = this.jumplist.forward(count);
        if (entry) {
          if (entry.uri === this.host.getUri()) {
            this.commitSelections(new SelectionSet(entry.ranges, entry.primaryIndex).normalize(doc));
          } else {
            await this.host.openLocation(entry.uri, entry.ranges, entry.primaryIndex);
          }
        }
        return;
      }

      // === Line & Selection Manipulation ===
      case 'select_all':
        this.commitSelections(selectAll(doc));
        return;
      case 'extend_line_below':
        this.commitSelections(extendLineBelow(this.selections, doc, count));
        return;
      case 'extend_to_line_bounds':
        this.commitSelections(extendToLineBounds(this.selections, doc));
        return;
      case 'shrink_to_line_bounds':
        this.commitSelections(shrinkToLineBounds(this.selections, doc));
        return;
      case 'collapse_selection':
        this.commitSelections(this.selections.map((r) => collapseRange(r, doc), doc));
        return;
      case 'flip_selections':
        this.commitSelections(this.selections.map((r) => flipRange(r), doc));
        return;
      case 'ensure_selections_forward':
        this.commitSelections(this.selections.map((r) => ensureForward(r), doc));
        return;
      case 'keep_primary_selection':
        this.commitSelections(this.selections.keepPrimary());
        return;
      case 'remove_primary_selection':
        this.commitSelections(this.selections.removePrimary());
        return;
      case 'rotate_selections_backward':
        this.commitSelections(this.selections.rotatePrimary(-count));
        return;
      case 'rotate_selections_forward':
        this.commitSelections(this.selections.rotatePrimary(count));
        return;
      case 'rotate_selection_contents_backward':
        await this.applyOutcome(rotateSelectionContents(this.selections, doc, 'backward', count));
        return;
      case 'rotate_selection_contents_forward':
        await this.applyOutcome(rotateSelectionContents(this.selections, doc, 'forward', count));
        return;
      case 'merge_selections':
        this.commitSelections(this.selections.mergeAll());
        return;
      case 'merge_consecutive_selections':
        this.commitSelections(this.selections.mergeConsecutive());
        return;
      case 'trim_selections':
        this.commitSelections(trimSelections(this.selections, doc));
        return;
      case 'align_selections':
        await this.applyOutcome(alignSelections(this.selections, doc));
        return;
      case 'copy_selection_on_next_line':
        this.commitSelections(copySelectionOnLine(this.selections, doc, 'next', count));
        return;
      case 'copy_selection_on_prev_line':
        this.commitSelections(copySelectionOnLine(this.selections, doc, 'prev', count));
        return;
      case 'split_selection_on_newline':
        this.commitSelections(splitSelectionsOnNewline(this.selections, doc));
        return;
      case 'match_brackets':
        this.commitSelections(matchBrackets(this.selections, doc, extend));
        return;

      // === Tree-sitter AST Motions ===
      case 'expand_selection':
      case 'shrink_selection':
      case 'select_prev_sibling':
      case 'select_next_sibling':
      case 'select_all_siblings':
      case 'select_all_children':
        await this.handleSyntaxTreeMotion(cmd);
        return;

      // === Unimpaired AST & Newline Actions ===
      case 'goto_next_function':
      case 'goto_prev_function':
      case 'goto_next_class':
      case 'goto_prev_class':
      case 'goto_next_parameter':
      case 'goto_prev_parameter':
      case 'goto_next_comment':
      case 'goto_prev_comment':
      case 'goto_next_test':
      case 'goto_prev_test':
      case 'goto_next_entry':
      case 'goto_prev_entry':
        this.handleAdjacentTextObject(cmd, count, extend);
        return;
      case 'swap_next_parameter':
      case 'swap_prev_parameter':
        await this.handleSwapParameter(cmd === 'swap_next_parameter' ? 'next' : 'prev');
        return;

      case 'add_newline_below':
      case 'add_newline_above': {
        const above = cmd === 'add_newline_above';
        const eol = this.host.getEol();
        const edits: TextEdit[] = [];
        for (const r of this.selections.ranges) {
          const line = doc.positionAt(rangeCursor(r, doc)).line;
          const pos = above ? doc.lineStart(line) : doc.lineEnd(line);
          edits.push({ start: pos, end: pos, newText: eol.repeat(count) });
        }
        await this.host.applyEdits(edits);
        this.syncDocument();
        return;
      }

      // === Insert Mode Entry ===
      case 'insert_mode':
      case 'append_mode':
      case 'insert_at_line_start':
      case 'insert_at_line_end': {
        const kindMap = {
          insert_mode: 'before',
          append_mode: 'after',
          insert_at_line_start: 'line_start',
          insert_at_line_end: 'line_end',
        } as const;
        this.mode = 'insert';
        this.activeInsertSession = { prefixCommand: cmd, text: '', ops: [] };
        this.commitSelections(enterInsertPositions(this.selections, doc, kindMap[cmd]), true);
        return;
      }
      case 'open_below':
      case 'open_above': {
        const outcome = openNewLine(
          this.selections,
          doc,
          cmd === 'open_above',
          this.host.getEol(),
          this.host.getTabSize(),
          this.host.getInsertSpaces(),
        );
        const applied = await this.applyOutcome(outcome, false);
        if (applied) {
          this.mode = 'insert';
          this.activeInsertSession = { prefixCommand: cmd, text: '', ops: [] };
        } else {
          this.setMessage('Buffer is read-only', 'warning');
        }
        return;
      }

      // === Changes ===
      case 'delete_selection':
      case 'delete_selection_noyank': {
        const outcome = deleteSelections(this.selections, doc, false);
        if (cmd === 'delete_selection' && outcome.yanked) {
          await this.writeRegister(register, outcome.yanked);
        }
        await this.applyOutcome(outcome);
        this.lastRepeatable = { kind: 'command', command: cmd };
        return;
      }
      case 'change_selection':
      case 'change_selection_noyank': {
        const outcome = deleteSelections(this.selections, doc, true);
        const applied = await this.applyOutcome(outcome, false);
        if (applied) {
          if (cmd === 'change_selection' && outcome.yanked) {
            await this.writeRegister(register, outcome.yanked);
          }
          this.mode = 'insert';
          this.activeInsertSession = { prefixCommand: cmd, text: '', ops: [] };
        } else {
          this.setMessage('Buffer is read-only', 'warning');
        }
        return;
      }
      case 'yank': {
        const outcome = yankSelections(this.selections, doc);
        if (outcome.yanked) {
          await this.writeRegister(register, outcome.yanked);
          if (outcome.highlighted) this.host.flashRanges(outcome.highlighted);
          this.setMessage(`Yanked ${outcome.yanked.length} selection(s) to register "${register}"`);
        }
        if (this.mode === 'select') this.mode = 'normal';
        return;
      }
      case 'yank_to_clipboard': {
        const outcome = yankSelections(this.selections, doc);
        if (outcome.yanked) {
          await this.writeRegister('+', outcome.yanked);
          if (outcome.highlighted) this.host.flashRanges(outcome.highlighted);
          this.setMessage(`Yanked ${outcome.yanked.length} selection(s) to clipboard`);
        }
        if (this.mode === 'select') this.mode = 'normal';
        return;
      }
      case 'yank_main_selection_to_clipboard': {
        const primaryText = doc.slice(rangeFrom(this.selections.primary), rangeTo(this.selections.primary));
        await this.writeRegister('+', [primaryText]);
        this.host.flashRanges([{ start: rangeFrom(this.selections.primary), end: rangeTo(this.selections.primary) }]);
        this.setMessage('Yanked primary selection to clipboard');
        if (this.mode === 'select') this.mode = 'normal';
        return;
      }
      case 'paste_after':
      case 'paste_before':
      case 'paste_clipboard_after':
      case 'paste_clipboard_before': {
        const reg = cmd.includes('clipboard') ? '+' : register;
        const before = cmd.endsWith('before');
        const vals = await this.readRegister(reg);
        if (vals.length === 0) {
          this.setMessage(`Register "${reg}" is empty`, 'warning');
          return;
        }
        const outcome = pasteValues(this.selections, doc, vals, before, count, this.host.getEol());
        await this.applyOutcome(outcome);
        return;
      }
      case 'replace_with_yanked':
      case 'replace_selections_with_clipboard': {
        const reg = cmd === 'replace_selections_with_clipboard' ? '+' : register;
        const vals = await this.readRegister(reg);
        if (vals.length === 0) {
          this.setMessage(`Register "${reg}" is empty`, 'warning');
          return;
        }
        const outcome = replaceWithYanked(this.selections, doc, vals, count);
        await this.applyOutcome(outcome);
        return;
      }
      case 'switch_case':
        await this.applyOutcome(transformCase(this.selections, doc, 'switch'));
        return;
      case 'switch_to_lowercase':
        await this.applyOutcome(transformCase(this.selections, doc, 'lower'));
        return;
      case 'switch_to_uppercase':
        await this.applyOutcome(transformCase(this.selections, doc, 'upper'));
        return;
      case 'increment':
        await this.applyOutcome(incrementOrDecrement(this.selections, doc, count));
        return;
      case 'decrement':
        await this.applyOutcome(incrementOrDecrement(this.selections, doc, -count));
        return;
      case 'indent':
        await this.applyOutcome(
          indentSelections(this.selections, doc, 'indent', count, this.host.getTabSize(), this.host.getInsertSpaces()),
        );
        return;
      case 'unindent':
        await this.applyOutcome(
          indentSelections(this.selections, doc, 'unindent', count, this.host.getTabSize(), this.host.getInsertSpaces()),
        );
        return;
      case 'join_selections':
        await this.applyOutcome(joinLines(this.selections, doc, false));
        return;
      case 'join_selections_space':
        await this.applyOutcome(joinLines(this.selections, doc, true));
        return;
      case 'earlier': {
        await this.navigateHistory('earlier', count, false);
        return;
      }
      case 'later': {
        await this.navigateHistory('later', count, false);
        return;
      }
      case 'toggle_comments':
        // Delegate to VS Code language-aware comment toggler if available, else pure fallback
        await this.host.executeHostCommand('toggle_comments');
        return;
      case 'toggle_block_comments':
        await this.host.executeHostCommand('toggle_block_comments');
        return;
      case 'repeat_last_insert':
        await this.replayLastRepeatable(count);
        return;

      // === Macros ===
      case 'record_macro': {
        const reg = register === '"' ? '@' : register;
        const res = this.macros.toggleRecording(reg);
        if (res.started) {
          this.setMessage(`Recording macro to register "${res.register}"`);
        } else {
          this.setMessage(`Recorded ${res.length} key(s) to register "${res.register}"`);
        }
        return;
      }
      case 'replay_macro': {
        const reg = register === '"' ? '@' : register;
        const res = await this.macros.replay(reg, count, (k) => this.handleKey(k));
        if (!res.ok && res.reason) {
          this.setMessage(res.reason, 'warning');
        }
        return;
      }

      // === Search & Prompt-based Operations ===
      case 'search':
      case 'rsearch': {
        const dir = cmd === 'search' ? 'next' : 'prev';
        this.lastSearchDirection = dir;
        const query = await this.host.openPrompt({
          kind: cmd === 'search' ? 'search_forward' : 'search_backward',
          prefix: cmd === 'search' ? '/' : '?',
          placeholder: 'Regex search pattern...',
        });
        if (query !== undefined && query.length > 0) {
          this.registers.write('/', [query]);
          this.saveJumpCheckpoint();
          this.runSearch(query, dir, 1, extend);
        }
        return;
      }
      case 'search_next':
      case 'search_prev': {
        const reg = register === '"' ? '/' : register;
        const pattern = this.registers.readFirst(reg);
        if (!pattern) {
          this.setMessage(`Register "${reg}" has no search pattern`, 'warning');
          return;
        }
        const dir =
          cmd === 'search_next'
            ? this.lastSearchDirection
            : this.lastSearchDirection === 'next'
              ? 'prev'
              : 'next';
        this.saveJumpCheckpoint();
        this.runSearch(pattern, dir, count, extend);
        return;
      }
      case 'search_selection_detect_word_boundaries':
      case 'search_selection': {
        const withBounds = cmd === 'search_selection_detect_word_boundaries';
        const pattern = buildSelectionSearchPattern(this.selections, doc, withBounds);
        if (pattern) {
          const reg = register === '"' ? '/' : register;
          this.registers.write(reg, [pattern]);
          this.lastSearchDirection = 'next';
          this.setMessage(`Search register "${reg}" set to /${pattern}/`);
        }
        return;
      }
      case 'select_regex': {
        const pattern = await this.host.openPrompt({
          kind: 'select_regex',
          prefix: 'select:',
          placeholder: 'Regex to select inside selections...',
        });
        if (pattern) {
          const next = selectRegexInSelections(this.selections, doc, pattern, this.config.smartCaseSearch);
          if (next) {
            this.commitSelections(next);
            this.setMessage(`Selected ${next.length} match(es)`);
          } else {
            this.setMessage(`No matches for /${pattern}/`, 'warning');
          }
        }
        return;
      }
      case 'split_selection': {
        const pattern = await this.host.openPrompt({
          kind: 'split_regex',
          prefix: 'split:',
          placeholder: 'Regex delimiter to split selections...',
        });
        if (pattern) {
          const next = splitSelectionsOnRegex(this.selections, doc, pattern, this.config.smartCaseSearch);
          this.commitSelections(next);
          this.setMessage(`Split into ${next.length} selection(s)`);
        }
        return;
      }
      case 'keep_selections':
      case 'remove_selections': {
        const keep = cmd === 'keep_selections';
        const pattern = await this.host.openPrompt({
          kind: keep ? 'keep_matching' : 'remove_matching',
          prefix: keep ? 'keep:' : 'remove:',
          placeholder: `Regex to ${keep ? 'keep' : 'remove'} selections...`,
        });
        if (pattern) {
          const next = filterSelectionsByRegex(this.selections, doc, pattern, keep, this.config.smartCaseSearch);
          if (next) {
            this.commitSelections(next);
            this.setMessage(`${next.length} selection(s) remaining`);
          } else {
            this.setMessage('No selections matched filter (kept previous)', 'warning');
          }
        }
        return;
      }

      // === Shell Piping ===
      case 'shell_pipe':
      case 'shell_pipe_to':
      case 'shell_insert_output':
      case 'shell_append_output':
      case 'shell_keep_pipe': {
        const prefixes: Record<string, string> = {
          shell_pipe: 'pipe:',
          shell_pipe_to: 'pipe-to:',
          shell_insert_output: 'insert-output:',
          shell_append_output: 'append-output:',
          shell_keep_pipe: 'keep-pipe:',
        };
        const shellCmd = await this.host.openPrompt({
          kind: cmd,
          prefix: prefixes[cmd],
          placeholder: 'Shell command...',
        });
        if (shellCmd && shellCmd.trim()) {
          await this.runShellOperation(cmd, shellCmd.trim());
        }
        return;
      }

      // === Command Mode ===
      case 'command_mode': {
        const line = await this.host.openPrompt({
          kind: 'command',
          prefix: ':',
          placeholder: 'Helix command (e.g. w, q, wq, sort, reflow 80, fmt, pipe ...)...',
        });
        if (line && line.trim()) {
          this.registers.write(':', [line.trim()]);
          await this.executeCommandLine(line);
        }
        return;
      }

      // === Host / VS Code / LSP / Window / Undo Commands ===
      default:
        await this.host.executeHostCommand(cmd, { count, register, extend });
        return;
    }
  }

  /**
   * Execute a `:` typable command string (e.g. `wq`, `sort`, `reflow 100`, `pipe tr a-z A-Z`).
   */
  async executeCommandLine(rawInput: string): Promise<void> {
    const parsed = parseCommandLine(rawInput);
    if (!parsed) return;

    const doc = this.syncDocument();

    switch (parsed.canonical) {
      case 'goto': {
        const n = parseInt(parsed.args[0] ?? '', 10);
        if (Number.isFinite(n) && n > 0) {
          this.saveJumpCheckpoint();
          this.commitSelections(gotoLineNumber(this.selections, doc, n, false));
        } else {
          this.setMessage('Usage: :goto <line_number>', 'error');
        }
        return;
      }
      case 'sort':
      case 'rsort':
        await this.applyOutcome(sortSelections(this.selections, doc, parsed.canonical === 'rsort'));
        return;
      case 'reflow': {
        const langWidth = resolveLanguageConfig(this.config, this.host.getLanguageId())?.textWidth;
        const width = parsed.args[0] ? parseInt(parsed.args[0], 10) : (langWidth ?? this.config.textWidth);
        const safeWidth = Number.isFinite(width) && width > 0 ? width : this.config.textWidth;
        await this.applyOutcome(reflowSelections(this.selections, doc, safeWidth));
        return;
      }
      case 'earlier':
      case 'later': {
        const spec = parseTimeSpec(parsed.rawArgs);
        if (!spec) {
          this.setMessage(`Invalid time/step specification: ${parsed.rawArgs}`, 'warning');
          return;
        }
        await this.navigateHistory(parsed.canonical, spec.value, spec.isTime);
        return;
      }
      case 'reverse-selection-contents': {
        const n = this.selections.length;
        if (n <= 1) return;
        const texts = this.selections.ranges.map((r) => doc.slice(rangeFrom(r), rangeTo(r))).reverse();
        const edits: TextEdit[] = this.selections.ranges.map((r, i) => ({
          start: rangeFrom(r),
          end: rangeTo(r),
          newText: texts[i],
        }));
        await this.host.applyEdits(edits);
        this.syncDocument();
        return;
      }
      case 'pipe':
        if (parsed.rawArgs) await this.runShellOperation('shell_pipe', parsed.rawArgs);
        return;
      case 'pipe-to':
        if (parsed.rawArgs) await this.runShellOperation('shell_pipe_to', parsed.rawArgs);
        return;
      case 'insert-output':
        if (parsed.rawArgs) await this.runShellOperation('shell_insert_output', parsed.rawArgs);
        return;
      case 'append-output':
        if (parsed.rawArgs) await this.runShellOperation('shell_append_output', parsed.rawArgs);
        return;
      case 'run-shell-command': {
        if (!parsed.rawArgs) return;
        const res = await this.host.runShell(parsed.rawArgs, undefined, {
          streamToOutput: true,
          label: parsed.rawArgs,
        });
        if (res.cancelled) {
          this.setMessage('Shell command cancelled', 'warning');
          return;
        }
        const out = (res.stdout || res.stderr || `Exited with ${res.exitCode}`).trim();
        this.setMessage(out.split('\n')[0] ?? '', res.exitCode === 0 ? 'info' : 'error');
        return;
      }
      case 'clipboard-yank':
        await this.executeCommand('yank_to_clipboard');
        return;
      case 'clipboard-yank-join': {
        const sep = parsed.rawArgs.length > 0 ? parsed.args.join(' ') : this.host.getEol();
        const values = yankSelections(this.selections, doc).yanked ?? [];
        const joined = values.join(sep);
        await this.writeRegister('+', [joined]);
        this.host.flashRanges(this.selections.ranges.map((r) => ({ start: rangeFrom(r), end: rangeTo(r) })));
        this.setMessage(`Yanked ${values.length} joined selection(s) to clipboard`);
        return;
      }
      case 'yank-diagnostic': {
        const cursor = rangeCursor(this.selections.primary, doc);
        const diags = this.host.getDiagnosticsAtOffset?.(cursor) ?? [];
        if (diags.length === 0) {
          this.setMessage('No diagnostics at cursor', 'warning');
          return;
        }
        const text = diags.join(this.host.getEol());
        await this.writeRegister('"', [text]);
        this.setMessage(`Yanked ${diags.length} diagnostic(s)`);
        return;
      }
      case 'git-stage-hunk':
        await this.host.executeHostCommand('git_stage_hunk');
        return;
      case 'git-revert-hunk':
        await this.host.executeHostCommand('git_revert_hunk');
        return;
      case 'git-diff-hunk':
        await this.host.executeHostCommand('git_diff_hunk');
        return;
      case 'clipboard-paste-after':
        await this.executeCommand('paste_clipboard_after');
        return;
      case 'clipboard-paste-before':
        await this.executeCommand('paste_clipboard_before');
        return;
      case 'clipboard-paste-replace':
        await this.executeCommand('replace_selections_with_clipboard');
        return;
      case 'set-option': {
        const [opt, val] = parsed.args;
        if (!opt || val === undefined) {
          this.setMessage('Usage: :set <option> <value>', 'warning');
          return;
        }
        this.applyRuntimeOption(opt, val);
        return;
      }
      case 'toggle-option': {
        const [opt] = parsed.args;
        if (opt === 'search.smart-case' || opt === 'smart-case') {
          this.config.smartCaseSearch = !this.config.smartCaseSearch;
          this.setMessage(`smartCaseSearch = ${this.config.smartCaseSearch}`);
        } else if (opt === 'search.wrap-around' || opt === 'wrap-around') {
          this.config.wrapAroundSearch = !this.config.wrapAroundSearch;
          this.setMessage(`wrapAroundSearch = ${this.config.wrapAroundSearch}`);
        } else {
          await this.host.executeHostCommand(`typable:${parsed.canonical}`, {
            args: parsed.args,
            rawArgs: parsed.rawArgs,
            force: parsed.force,
          });
        }
        return;
      }
      case 'get-option': {
        const [opt] = parsed.args;
        if (opt === 'text-width') this.setMessage(`text-width = ${this.config.textWidth}`);
        else if (opt === 'search.smart-case') this.setMessage(`smart-case = ${this.config.smartCaseSearch}`);
        else if (opt === 'search.wrap-around') this.setMessage(`wrap-around = ${this.config.wrapAroundSearch}`);
        else if (opt === 'line-number') this.setMessage(`line-number = ${this.config.lineNumber}`);
        else this.setMessage(`Unknown option: ${opt}`, 'warning');
        return;
      }
      case 'echo':
        this.setMessage(parsed.rawArgs);
        return;
      case 'noop':
        return;
      default:
        await this.host.executeHostCommand(`typable:${parsed.canonical}`, {
          name: parsed.name,
          args: parsed.args,
          rawArgs: parsed.rawArgs,
          force: parsed.force,
        });
        return;
    }
  }

  private applyRuntimeOption(opt: string, val: string): void {
    if (opt === 'text-width') {
      const n = parseInt(val, 10);
      if (Number.isFinite(n) && n > 0) {
        this.config.textWidth = n;
        this.setMessage(`text-width = ${n}`);
      }
    } else if (opt === 'search.smart-case' || opt === 'smart-case') {
      this.config.smartCaseSearch = val === 'true';
      this.setMessage(`smart-case = ${this.config.smartCaseSearch}`);
    } else if (opt === 'search.wrap-around' || opt === 'wrap-around') {
      this.config.wrapAroundSearch = val === 'true';
      this.setMessage(`wrap-around = ${this.config.wrapAroundSearch}`);
    } else if (opt === 'line-number' && (val === 'relative' || val === 'absolute' || val === 'unchanged')) {
      this.config.lineNumber = val;
      this.setMessage(`line-number = ${val}`);
    } else {
      this.setMessage(`Unknown option: ${opt}`, 'warning');
    }
  }

  private runSearch(pattern: string, dir: 'next' | 'prev', count: number, extend: boolean): void {
    const doc = this.syncDocument();
    const res = searchNextOrPrev(this.selections, doc, pattern, dir, count, {
      smartCase: this.config.smartCaseSearch,
      wrapAround: this.config.wrapAroundSearch,
      extend,
    });
    if (!res.found) {
      this.setMessage(`Pattern not found: /${pattern}/`, 'warning');
      return;
    }
    this.commitSelections(res.selections);
    const wrapNote = res.wrapped ? ' (wrapped)' : '';
    this.setMessage(`Match ${res.index + 1}/${res.total}${wrapNote}`);
  }

  private async runShellOperation(
    op: 'shell_pipe' | 'shell_pipe_to' | 'shell_insert_output' | 'shell_append_output' | 'shell_keep_pipe',
    command: string,
  ): Promise<void> {
    const doc = this.syncDocument();

    if (op === 'shell_pipe_to') {
      for (const r of this.selections.ranges) {
        const input = doc.slice(rangeFrom(r), rangeTo(r));
        const res = await this.host.runShell(command, input, { label: `pipe-to: ${command}` });
        if (res.cancelled) {
          this.setMessage('Shell pipe cancelled', 'warning');
          return;
        }
      }
      this.setMessage(`Piped ${this.selections.length} selection(s) to \`${command}\``);
      return;
    }

    if (op === 'shell_keep_pipe') {
      const kept: HelixRange[] = [];
      for (const r of this.selections.ranges) {
        const input = doc.slice(rangeFrom(r), rangeTo(r));
        const res = await this.host.runShell(command, input, { label: `keep-pipe: ${command}` });
        if (res.cancelled) {
          this.setMessage('Shell filter cancelled', 'warning');
          return;
        }
        if (res.exitCode === 0) kept.push(r);
      }
      if (kept.length > 0) {
        this.commitSelections(new SelectionSet(kept, 0).normalize(doc));
        this.setMessage(`Kept ${kept.length}/${this.selections.length} selection(s)`);
      } else {
        this.setMessage('No selections returned exit code 0', 'warning');
      }
      return;
    }

    const edits: TextEdit[] = [];
    const nextRanges: HelixRange[] = [];
    let delta = 0;

    for (const r of this.selections.ranges) {
      const from = rangeFrom(r);
      const to = rangeTo(r);
      const stdin = op === 'shell_pipe' ? doc.slice(from, to) : undefined;
      const res = await this.host.runShell(command, stdin, { label: `${op}: ${command}` });
      if (res.cancelled) {
        this.setMessage('Shell command cancelled', 'warning');
        return;
      }
      if (res.exitCode !== 0 && res.stderr) {
        this.setMessage(`Shell error (${res.exitCode}): ${res.stderr.trim().split('\n')[0]}`, 'error');
        return;
      }
      const out = res.stdout;
      if (op === 'shell_pipe') {
        edits.push({ start: from, end: to, newText: out });
        const newFrom = from + delta;
        const newTo = newFrom + out.length;
        delta += out.length - (to - from);
        nextRanges.push({ anchor: newFrom, head: newTo });
      } else if (op === 'shell_insert_output') {
        edits.push({ start: from, end: from, newText: out });
        const newFrom = from + delta;
        const newTo = newFrom + out.length;
        delta += out.length;
        nextRanges.push({ anchor: newFrom, head: newTo });
      } else {
        edits.push({ start: to, end: to, newText: out });
        const newFrom = to + delta;
        const newTo = newFrom + out.length;
        delta += out.length;
        nextRanges.push({ anchor: newFrom, head: newTo });
      }
    }

    await this.host.applyEdits(edits);
    const nextDoc = this.syncDocument();
    this.commitSelections(new SelectionSet(nextRanges, this.selections.primaryIndex).normalize(nextDoc));
  }

  private async handleSyntaxTreeMotion(
    cmd:
      | 'expand_selection'
      | 'shrink_selection'
      | 'select_prev_sibling'
      | 'select_next_sibling'
      | 'select_all_siblings'
      | 'select_all_children',
  ): Promise<void> {
    const ts = this.host.treeSitter;
    const doc = this.syncDocument();
    const uri = this.host.getUri();
    const lang = this.host.getLanguageId();

    if (!ts) {
      await this.host.executeHostCommand(cmd);
      return;
    }

    if (cmd === 'select_all_siblings' || cmd === 'select_all_children') {
      const nextRanges: HelixRange[] = [];
      for (const r of this.selections.ranges) {
        const nodes =
          cmd === 'select_all_siblings'
            ? ts.allSiblings(uri, lang, doc.text, rangeFrom(r), rangeTo(r))
            : ts.allChildren(uri, lang, doc.text, rangeFrom(r), rangeTo(r));
        if (nodes && nodes.length > 0) {
          for (const n of nodes) nextRanges.push({ anchor: n.start, head: n.end });
        } else {
          nextRanges.push(r);
        }
      }
      this.commitSelections(new SelectionSet(nextRanges, 0).normalize(doc));
      return;
    }

    let anyMatched = false;
    const next = this.selections.map((r) => {
      const from = rangeFrom(r);
      const to = rangeTo(r);
      const node =
        cmd === 'expand_selection'
          ? ts.expandSelection(uri, lang, doc.text, from, to)
          : cmd === 'shrink_selection'
            ? ts.shrinkSelection(uri, lang, doc.text, from, to)
            : cmd === 'select_prev_sibling'
              ? ts.prevSibling(uri, lang, doc.text, from, to)
              : ts.nextSibling(uri, lang, doc.text, from, to);
      if (node) {
        anyMatched = true;
        return { anchor: node.start, head: node.end };
      }
      return r;
    }, doc);

    if (anyMatched) {
      this.commitSelections(next);
    } else {
      // Fall back to VS Code smartSelect for languages without a WASM grammar
      await this.host.executeHostCommand(cmd);
    }
  }

  private handleAdjacentTextObject(cmd: string, count: number, extend: boolean): void {
    const doc = this.syncDocument();
    const ts = this.host.treeSitter;
    const direction: 'next' | 'prev' = cmd.includes('_next_') ? 'next' : 'prev';
    const kindMap: Record<string, TextObjectKind> = {
      function: 'function',
      class: 'class',
      parameter: 'parameter',
      comment: 'comment',
      test: 'test',
      entry: 'entry',
    };
    const suffix = cmd.split('_').pop() ?? '';
    const kind = kindMap[suffix];
    if (!kind || !ts) return;

    const uri = this.host.getUri();
    const lang = this.host.getLanguageId();

    const next = this.selections.map((r) => {
      let cur = r;
      for (let i = 0; i < count; i++) {
        const cursor = direction === 'prev' ? rangeFrom(cur) : rangeCursor(cur, doc);
        const node = ts.findAdjacentTextObject(uri, lang, doc.text, cursor, kind, direction);
        if (!node) break;
        cur = extend ? putCursor(cur, node.start, true, doc) : { anchor: node.start, head: node.end };
      }
      return cur;
    }, doc);

    this.commitSelections(next);
  }

  private async handleSwapParameter(direction: 'next' | 'prev'): Promise<void> {
    const doc = this.syncDocument();
    const ts = this.host.treeSitter;
    if (!ts) return;
    const uri = this.host.getUri();
    const lang = this.host.getLanguageId();

    const cursor = rangeCursor(this.selections.primary, doc);
    const current = ts.getTextObject(uri, lang, doc.text, cursor, 'parameter', true);
    if (!current) return;
    const neighbor = ts.findAdjacentTextObject(
      uri,
      lang,
      doc.text,
      direction === 'next' ? current.end : current.start,
      'parameter',
      direction,
    );
    if (!neighbor || neighbor.start === current.start) return;
    // Ensure non-overlapping
    const [first, second] =
      current.start < neighbor.start ? [current, neighbor] : [neighbor, current];
    if (first.end > second.start) return;

    const firstText = doc.slice(first.start, first.end);
    const secondText = doc.slice(second.start, second.end);
    const edits: TextEdit[] = [
      { start: first.start, end: first.end, newText: secondText },
      { start: second.start, end: second.end, newText: firstText },
    ];
    const delta = secondText.length - firstText.length;
    const newRange: HelixRange =
      direction === 'next'
        ? { anchor: second.start + delta, head: second.start + delta + firstText.length }
        : { anchor: first.start, head: first.start + secondText.length };
    await this.applyOutcome({
      edits,
      nextSelections: SelectionSet.single(newRange),
    });
  }

  private async replayLastRepeatable(count: number): Promise<void> {
    if (!this.lastRepeatable) return;
    const rep = this.lastRepeatable;
    for (let i = 0; i < count; i++) {
      const doc = this.syncDocument();
      if (rep.kind === 'command' && rep.command === 'replace' && rep.arg) {
        await this.applyOutcome(replaceWithChar(this.selections, doc, rep.arg));
      } else if (rep.kind === 'command' && rep.command) {
        await this.executeCommand(rep.command);
      } else if (rep.kind === 'insert_session' && rep.insertedText !== undefined) {
        const prefix = rep.insertPrefixCommand ?? 'insert_mode';
        if (prefix === 'change_selection' || prefix === 'change_selection_noyank') {
          const del = deleteSelections(this.selections, doc, true);
          await this.applyOutcome(del, false);
        } else if (prefix === 'open_below' || prefix === 'open_above') {
          const opened = openNewLine(
            this.selections,
            doc,
            prefix === 'open_above',
            this.host.getEol(),
            this.host.getTabSize(),
            this.host.getInsertSpaces(),
          );
          await this.applyOutcome(opened, false);
        } else {
          const kindMap: Record<string, 'before' | 'after' | 'line_start' | 'line_end'> = {
            insert_mode: 'before',
            append_mode: 'after',
            insert_at_line_start: 'line_start',
            insert_at_line_end: 'line_end',
          };
          this.commitSelections(enterInsertPositions(this.selections, doc, kindMap[prefix] ?? 'before'), false);
        }
        const refreshed = this.syncDocument();
        const ops: InsertOp[] =
          rep.insertOps && rep.insertOps.length > 0
            ? rep.insertOps
            : rep.insertedText.length > 0
              ? [{ kind: 'insert', text: rep.insertedText }]
              : [];

        if (ops.length > 0) {
          // Compute net edit per selection across all cursors simultaneously!
          const edits: TextEdit[] = [];
          const nextRanges: HelixRange[] = [];
          let shift = 0;

          for (const r of this.selections.ranges) {
            let deleteBefore = 0;
            let buf = '';
            for (const op of ops) {
              if (op.kind === 'insert' && op.text) {
                buf += op.text;
              } else if (op.kind === 'backspace' && op.count) {
                if (buf.length >= op.count) {
                  buf = buf.slice(0, buf.length - op.count);
                } else {
                  const remaining = op.count - buf.length;
                  buf = '';
                  deleteBefore += remaining;
                }
              }
            }
            const editStart = Math.max(0, r.head - deleteBefore);
            const editEnd = r.head;
            edits.push({ start: editStart, end: editEnd, newText: buf });
            const endPos = editStart + shift + buf.length;
            shift += buf.length - (editEnd - editStart);
            nextRanges.push({ anchor: endPos, head: endPos });
          }

          await this.applyOutcome(
            { edits, nextSelections: new SelectionSet(nextRanges, this.selections.primaryIndex) },
            false,
          );
          const afterDoc = this.syncDocument();
          const blockRanges = this.selections.ranges.map((r) =>
            pointRange(Math.max(0, r.head - 1), afterDoc),
          );
          this.commitSelections(new SelectionSet(blockRanges, this.selections.primaryIndex).normalize(afterDoc));
        } else {
          this.commitSelections(
            this.selections.map((r) => pointRange(r.head, refreshed), refreshed),
          );
        }
      }
    }
  }

  private async navigateHistory(
    direction: 'earlier' | 'later',
    value: number,
    isTime: boolean,
  ): Promise<void> {
    const uri = this.host.getUri();
    const doc = this.syncDocument();
    this.history.ensureSnapshot(uri, doc.text, this.selections.ranges, this.selections.primaryIndex);
    const target =
      direction === 'earlier'
        ? this.history.earlier(uri, value, isTime)
        : this.history.later(uri, value, isTime);
    if (!target) {
      this.setMessage(direction === 'earlier' ? 'Already at oldest change' : 'Already at newest change', 'info');
      return;
    }
    if (target.text !== doc.text) {
      const ok = await this.host.applyEdits([{ start: 0, end: doc.length, newText: target.text }]);
      if (!ok) return;
    }
    const nextDoc = this.syncDocument();
    const restored = new SelectionSet(target.selections, target.primaryIndex).normalize(
      nextDoc,
      this.mode !== 'insert',
    );
    this.commitSelections(restored);
    const ageSec = Math.max(0, Math.round((Date.now() - target.timestamp) / 1000));
    this.setMessage(`Revision #${target.id} (${ageSec}s ago)`);
  }

  private async applyOutcome(
    outcome: { edits: TextEdit[]; nextSelections: SelectionSet },
    ensureBlock = true,
  ): Promise<boolean> {
    const uri = this.host.getUri();
    if (outcome.edits.length > 0) {
      const beforeDoc = this.syncDocument();
      this.history.ensureSnapshot(uri, beforeDoc.text, this.selections.ranges, this.selections.primaryIndex);
      const ok = await this.host.applyEdits(outcome.edits);
      if (!ok) return false;
    }
    const nextDoc = this.syncDocument();
    const normalized = outcome.nextSelections.normalize(nextDoc, ensureBlock);
    this.commitSelections(normalized);
    if (outcome.edits.length > 0) {
      this.history.record(uri, nextDoc.text, normalized.ranges, normalized.primaryIndex);
    }
    return true;
  }

  private async writeRegister(reg: string, values: string[]): Promise<void> {
    this.registers.write(reg, values);
    const syncClipboard =
      reg === '+' || reg === '*' || (reg === '"' && this.config.useSystemClipboard);
    if (syncClipboard) {
      const joined = values.join(this.host.getEol());
      this.lastClipboardSyncText = joined;
      this.lastClipboardSyncValues = [...values];
      this.registers.write('"', values);
      this.registers.write('+', values);
      await this.host.writeClipboard(joined);
    }
  }

  private async readRegister(reg: string): Promise<string[]> {
    const doc = this.syncDocument();
    const useClipboard =
      reg === '+' || reg === '*' || (reg === '"' && this.config.useSystemClipboard);
    if (useClipboard) {
      const clipboard = await this.host.readClipboard();
      // Preserve multi-selection array when clipboard hasn't changed externally since our last yank
      if (
        this.lastClipboardSyncText !== null &&
        this.lastClipboardSyncValues !== null &&
        clipboard === this.lastClipboardSyncText
      ) {
        return [...this.lastClipboardSyncValues];
      }
      return clipboard.length > 0 ? [clipboard] : [];
    }
    return this.registers.read(reg, {
      uri: this.host.getUri(),
      doc,
      selections: this.selections,
    });
  }

  /** Pure helper exposed for unit testing line comments without VS Code. */
  async toggleCommentsPure(commentToken = '//'): Promise<void> {
    const doc = this.syncDocument();
    await this.applyOutcome(toggleLineComments(this.selections, doc, commentToken));
  }
}
