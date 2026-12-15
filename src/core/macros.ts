/**
 * Helix Macro Recorder & Player (`Q` record/stop, `q` replay, supports named registers & counts).
 */
export class MacroManager {
  private recordingRegister: string | null = null;
  private buffer: string[] = [];
  private stored = new Map<string, string[]>();
  private replayDepth = 0;
  private readonly maxReplayDepth = 16;

  get isRecording(): boolean {
    return this.recordingRegister !== null;
  }

  get activeRegister(): string | null {
    return this.recordingRegister;
  }

  get isReplaying(): boolean {
    return this.replayDepth > 0;
  }

  /**
   * Toggle recording (`Q`). Starts recording to `register` (default `@`), or stops and saves.
   */
  toggleRecording(register = '@'): { started: boolean; register: string; length: number } {
    if (this.recordingRegister !== null) {
      const reg = this.recordingRegister;
      const recorded = [...this.buffer];
      this.stored.set(reg, recorded);
      this.recordingRegister = null;
      this.buffer = [];
      return { started: false, register: reg, length: recorded.length };
    } else {
      this.recordingRegister = register;
      this.buffer = [];
      return { started: true, register, length: 0 };
    }
  }

  recordKey(key: string): void {
    if (this.recordingRegister !== null) {
      this.buffer.push(key);
    }
  }

  getMacro(register = '@'): string[] | undefined {
    return this.stored.get(register);
  }

  setMacro(register: string, keys: string[]): void {
    this.stored.set(register, [...keys]);
  }

  async replay(
    register: string,
    count: number,
    dispatchKey: (key: string) => Promise<unknown> | unknown,
  ): Promise<{ ok: boolean; reason?: string }> {
    if (this.replayDepth >= this.maxReplayDepth) {
      return { ok: false, reason: 'Maximum macro recursion depth reached' };
    }
    const keys = this.stored.get(register);
    if (!keys || keys.length === 0) {
      return { ok: false, reason: `No macro recorded in register "${register}"` };
    }
    this.replayDepth++;
    try {
      for (let i = 0; i < count; i++) {
        for (const k of keys) {
          await dispatchKey(k);
        }
      }
      return { ok: true };
    } finally {
      this.replayDepth--;
    }
  }
}
