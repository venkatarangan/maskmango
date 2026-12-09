import { each, fixByShape, type Rule, type RuleHit } from './types';

const PAN = /^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/;
const SHAPE = 'LLLLLDDDDL';

// PAN: AAAAA9999A, fourth letter is the holder type. OCR look-alikes are fixed by position.
export const pan: Rule = {
  id: 'pan',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const { start, end, m } of each(/(?<![A-Za-z0-9])[A-Z0-9]{10}(?![A-Za-z0-9])/, text)) {
      const raw = m[0];
      if (PAN.test(raw)) {
        hits.push({ category: 'pan', start, end, confidence: ctx.hint('pan', start) ? 0.97 : 0.9 });
        continue;
      }
      const fixed = fixByShape(raw, SHAPE);
      const realDigits = raw.slice(5, 9).replace(/\D/g, '').length;
      if (fixed.changed && PAN.test(fixed.text) && realDigits >= 2) hits.push({ category: 'pan', start, end, confidence: 0.7 });
    }
    return hits;
  },
};
