import type { CategoryId } from '../types';
import type { HintKind } from '../labels/dictionary';
import type { DocType } from '../templates';

export type ViewKind = 'line' | 'digits';

export interface RuleHit {
  category: CategoryId;
  start: number;
  end: number;
  confidence: number;
}

export interface RuleContext {
  /** Is there a label of this kind right before the character at `start` (same line), or above it? */
  hint(kind: HintKind, start: number): boolean;
  /** ISO region for phone parsing, e.g. "IN". */
  region: string;
  /**
   * The kinds of ID document the page was recognised as (by header words or by structure). Inside one the
   * rules prefer recall: over-masking a number on an ID card is the safe way to be wrong.
   */
  docTypes: ReadonlySet<DocType>;
}

/**
 * A detector over text. `line` views are the line's words joined by spaces; `digits` views are
 * runs of number-like words glued together with OCR look-alikes already turned into digits.
 */
export interface Rule {
  id: string;
  views: ViewKind[];
  find(text: string, view: ViewKind, ctx: RuleContext): RuleHit[];
}

export function* each(re: RegExp, text: string): Generator<{ start: number; end: number; m: RegExpExecArray }> {
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m: RegExpExecArray | null;
  while ((m = r.exec(text))) {
    yield { start: m.index, end: m.index + m[0].length, m };
    if (m[0].length === 0) r.lastIndex++;
  }
}

/** OCR look-alikes, applied position by position for fixed-format IDs (PAN, EPIC). */
const TO_DIGIT: Record<string, string> = { O: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };
const TO_LETTER: Record<string, string> = { '0': 'O', '1': 'I', '5': 'S', '8': 'B', '2': 'Z' };

/** Fixes look-alikes in a candidate according to a pattern of 'L' (letter) and 'D' (digit) slots. */
export function fixByShape(candidate: string, shape: string): { text: string; changed: boolean } {
  let out = '';
  let changed = false;
  for (let i = 0; i < candidate.length; i++) {
    const c = candidate[i];
    let r = c;
    if (shape[i] === 'D' && /[A-Z]/.test(c)) r = TO_DIGIT[c] ?? c;
    else if (shape[i] === 'L' && /\d/.test(c)) r = TO_LETTER[c] ?? c;
    if (r !== c) changed = true;
    out += r;
  }
  return { text: out, changed };
}
