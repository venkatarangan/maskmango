import { each, type Rule, type RuleHit } from './types';

// Passport numbers. Indian: a letter and seven digits, found with or without a label. Anything else
// (including the US 9 digits) needs a "Passport No" label next to it. On a page recognised as a passport (or
// right after a passport label) the number may have been misread: a leading letter OCR split into two
// characters, or a digit read as a letter ("Je369854"), still counts.
export const passport: Rule = {
  id: 'passport',
  views: ['line', 'digits'],
  find(text, view, ctx) {
    const hits: RuleHit[] = [];
    const onPage = ctx.docTypes.has('passport');
    if (view === 'line') {
      for (const { start, end } of each(/(?<![A-Za-z0-9])[A-PR-WY][1-9]\d{6}(?![A-Za-z0-9])/, text)) {
        hits.push({ category: 'passport', start, end, confidence: ctx.hint('passport', start) ? 0.95 : onPage ? 0.9 : 0.6 });
      }
      for (const { start, end } of each(/(?<![A-Za-z0-9])(?=[A-Z0-9]*\d)[A-Z0-9]{6,9}(?![A-Za-z0-9])/, text)) {
        if (ctx.hint('passport', start)) hits.push({ category: 'passport', start, end, confidence: 0.85 });
      }
      if (onPage) {
        // A letter and seven characters of which at least five are digits, the second one possibly a look-alike letter.
        for (const { start, end, m } of each(/(?<![A-Za-z0-9])[A-Z][A-Za-z0-9]\d{6}(?![A-Za-z0-9])|(?<![A-Za-z0-9])[A-Z][A-Z0-9]{0,2}\d{5,6}(?![A-Za-z0-9\/])/i, text)) {
          const digits = (m[0].match(/\d/g) ?? []).length;
          if (digits >= 5 && digits < m[0].length && /^[A-Za-z]/.test(m[0]) && m[0].length >= 7 && m[0].length <= 9) hits.push({ category: 'passport', start, end, confidence: 0.6 });
        }
      }
    } else {
      for (const { start, end } of each(/(?<!\d)\d{9}(?!\d)/, text)) {
        if (ctx.hint('passport', start)) hits.push({ category: 'passport', start, end, confidence: 0.85 });
      }
    }
    return hits;
  },
};
