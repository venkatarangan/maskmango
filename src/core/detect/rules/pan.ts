import { each, fixByShape, type Rule, type RuleHit } from './types';

const PAN = /^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/;
/** The shape without the holder-type rule on the fourth letter: specimen cards use any letter there. */
const PAN_SHAPE = /^[A-Z]{5}\d{4}[A-Z]$/;
const SHAPE = 'LLLLLDDDDL';

// PAN: AAAAA9999A, fourth letter is the holder type. OCR look-alikes are fixed by position. On a PAN card, or
// right after a PAN label, any AAAAA9999A counts and so does a token a character off that shape (an extra or
// missing character is what OCR does to a small number): over-masking there is the safe mistake.
export const pan: Rule = {
  id: 'pan',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    const onCard = ctx.docTypes.has('pan');
    for (const { start, end, m } of each(/(?<![A-Za-z0-9])[A-Z0-9]{9,11}(?![A-Za-z0-9])/, text)) {
      const raw = m[0];
      const labelled = ctx.hint('pan', start);
      const context = onCard || labelled;
      if (raw.length === 10) {
        if (PAN.test(raw)) {
          hits.push({ category: 'pan', start, end, confidence: labelled ? 0.97 : 0.9 });
          continue;
        }
        if (context && PAN_SHAPE.test(raw)) {
          hits.push({ category: 'pan', start, end, confidence: labelled ? 0.9 : 0.8 });
          continue;
        }
        const fixed = fixByShape(raw, SHAPE);
        const realDigits = raw.slice(5, 9).replace(/\D/g, '').length;
        if (fixed.changed && PAN.test(fixed.text) && realDigits >= 2) hits.push({ category: 'pan', start, end, confidence: 0.7 });
        else if (context && fixed.changed && PAN_SHAPE.test(fixed.text) && realDigits >= 1) hits.push({ category: 'pan', start, end, confidence: 0.65 });
      }
      if (context && looksLikePanLoosely(raw)) hits.push({ category: 'pan', start, end, confidence: 0.6 });
    }
    return hits;
  },
};

/** Nine to eleven characters that are a PAN with one character lost or added: 4-5 letters, 3-4 digits (or look-alikes), a letter. */
function looksLikePanLoosely(raw: string): boolean {
  if (raw.length === 10 && PAN_SHAPE.test(raw)) return false;
  if (!/^[A-Z]{4}/.test(raw) || !/[A-Z0-9]$/.test(raw)) return false;
  const middle = raw.slice(4, -1);
  const digits = (middle.match(/[0-9OSBZI]/g) ?? []).length;
  const realDigits = (middle.match(/\d/g) ?? []).length;
  return middle.length >= 4 && middle.length <= 6 && digits >= 3 && realDigits >= 2 && /[A-Z]/.test(raw[raw.length - 1]);
}
