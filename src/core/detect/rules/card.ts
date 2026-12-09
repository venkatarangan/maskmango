import { luhnValid } from '../validators/luhn';
import { each, type Rule, type RuleHit } from './types';

/** Visa, Mastercard, Amex, Discover, RuPay, UnionPay (62), JCB and Diners prefixes. */
export function knownCardPrefix(d: string): boolean {
  return /^(4|5[1-5]|2(?:2[2-9]\d|[3-6]\d\d|7[01]\d|720)|3[47]|35|6011|65|64[4-9]|60|62|81|82|508|30[0-5]|36|38|39)/.test(d);
}

// Payment cards: 13-19 digits that pass the Luhn check and either start like a real card network or
// follow a card label (a random Luhn-valid number is not enough on its own).
export const card: Rule = {
  id: 'card',
  views: ['digits'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const { start, end, m } of each(/(?<!\d)\d{13,19}(?!\d)/, text)) {
      if (!luhnValid(m[0])) continue;
      const hint = ctx.hint('card', start);
      if (hint) hits.push({ category: 'card', start, end, confidence: 0.92 });
      else if (knownCardPrefix(m[0])) hits.push({ category: 'card', start, end, confidence: 0.88 });
    }
    return hits;
  },
};
