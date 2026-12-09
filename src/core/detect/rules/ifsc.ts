import { each, type Rule, type RuleHit } from './types';

// IFSC: four letters (bank), a zero, six characters (branch).
export const ifsc: Rule = {
  id: 'ifsc',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const { start, end } of each(/(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/, text)) {
      hits.push({ category: 'ifsc', start, end, confidence: ctx.hint('ifsc', start) ? 0.95 : 0.8 });
    }
    return hits;
  },
};
