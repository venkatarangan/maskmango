import { each, type Rule, type RuleHit } from './types';

// Bank account numbers are just digits, so they are only recognised next to an account label.
export const bankAccount: Rule = {
  id: 'bankAccount',
  views: ['digits'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const { start, end } of each(/(?<!\d)\d{9,18}(?!\d)/, text)) {
      if (ctx.hint('account', start)) hits.push({ category: 'bankAccount', start, end, confidence: 0.85 });
    }
    return hits;
  },
};
