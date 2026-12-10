import { each, fixByShape, type Rule, type RuleHit } from './types';

// Voter ID (EPIC): three letters and seven digits; older cards: the state code, then the constituency, part and
// serial numbers separated by slashes (AP/05/012/0123456).
export const epic: Rule = {
  id: 'epic',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const { start, end, m } of each(/(?<![A-Za-z0-9])[A-Z0-9]{10}(?![A-Za-z0-9])/, text)) {
      const hint = ctx.hint('voter', start);
      if (/^[A-Z]{3}\d{7}$/.test(m[0])) {
        hits.push({ category: 'voterId', start, end, confidence: hint ? 0.95 : 0.75 });
        continue;
      }
      const fixed = fixByShape(m[0], 'LLLDDDDDDD');
      if (fixed.changed && /^[A-Z]{3}\d{7}$/.test(fixed.text) && m[0].slice(3).replace(/\D/g, '').length >= 4 && hint) {
        hits.push({ category: 'voterId', start, end, confidence: 0.7 });
      }
    }
    // The old format: its slashes make it unmistakable, so it needs no label beside it.
    for (const { start, end } of each(/(?<![A-Za-z0-9/])[A-Z]{2}\s?[/|]\s?\d{2,3}\s?[/|]\s?\d{2,4}\s?[/|]\s?\d{5,7}(?![0-9/])/, text)) {
      hits.push({ category: 'voterId', start, end, confidence: ctx.hint('voter', start) ? 0.95 : 0.85 });
    }
    return hits;
  },
};
