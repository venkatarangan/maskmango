import { each, type Rule, type RuleHit } from './types';

// Passport numbers. Indian: a letter and seven digits, found with or without a label. Anything else
// (including the US 9 digits) needs a "Passport No" label next to it.
export const passport: Rule = {
  id: 'passport',
  views: ['line', 'digits'],
  find(text, view, ctx) {
    const hits: RuleHit[] = [];
    if (view === 'line') {
      for (const { start, end } of each(/(?<![A-Za-z0-9])[A-PR-WY][1-9]\d{5}[1-9](?![A-Za-z0-9])/, text)) {
        hits.push({ category: 'passport', start, end, confidence: ctx.hint('passport', start) ? 0.95 : 0.6 });
      }
      for (const { start, end } of each(/(?<![A-Za-z0-9])(?=[A-Z0-9]*\d)[A-Z0-9]{6,9}(?![A-Za-z0-9])/, text)) {
        if (ctx.hint('passport', start)) hits.push({ category: 'passport', start, end, confidence: 0.85 });
      }
    } else {
      for (const { start, end } of each(/(?<!\d)\d{9}(?!\d)/, text)) {
        if (ctx.hint('passport', start)) hits.push({ category: 'passport', start, end, confidence: 0.85 });
      }
    }
    return hits;
  },
};
