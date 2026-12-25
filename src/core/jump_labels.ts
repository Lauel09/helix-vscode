import { TextDocumentModel } from './document';
import { JumpLabelTarget, ViewportInfo } from './types';

/**
 * Home-row-prioritized lowercase alphabet for ergonomic 2-char Helix `gw` jump labels.
 * 26 * 26 = 676 unique labels, more than enough for any viewport.
 */
export const DEFAULT_JUMP_ALPHABET = 'asdfghjklqwertyuiopzxcvbnm';

const WORD_RE = /[\p{L}\p{N}_]+/gu;

/**
 * Compute two-character jump labels for all visible words within the viewport.
 */
export function computeWordJumpLabels(
  doc: TextDocumentModel,
  viewport: ViewportInfo,
  alphabet = DEFAULT_JUMP_ALPHABET,
): JumpLabelTarget[] {
  if (doc.lineCount === 0 || doc.length === 0) return [];
  const chars = [...alphabet];
  if (chars.length === 0) return [];

  const maxLabels = chars.length * chars.length;
  const top = Math.max(0, Math.min(doc.lineCount - 1, viewport.topLine));
  const bottom = Math.max(top, Math.min(doc.lineCount - 1, viewport.bottomLine));

  const targets: JumpLabelTarget[] = [];
  let labelIndex = 0;

  for (let line = top; line <= bottom; line++) {
    const lineText = doc.lineText(line);
    if (!lineText) continue;
    const lineStart = doc.lineStart(line);

    WORD_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = WORD_RE.exec(lineText)) !== null) {
      if (labelIndex >= maxLabels) return targets;
      const first = chars[Math.floor(labelIndex / chars.length)];
      const second = chars[labelIndex % chars.length];
      targets.push({
        label: first + second,
        start: lineStart + match.index,
        end: lineStart + match.index + match[0].length,
      });
      labelIndex++;
    }
  }

  return targets;
}
