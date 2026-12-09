import { verhoeffValid } from '../validators/verhoeff';
import { each, type Rule, type RuleHit } from './types';

// 12-digit Aadhaar (first digit 2-9, Verhoeff), 16-digit Virtual ID, and the masked "XXXX XXXX 1234" form.
export const aadhaar: Rule = {
  id: 'aadhaar',
  views: ['digits', 'line'],
  find(text, view, ctx) {
    const hits: RuleHit[] = [];
    if (view === 'digits') {
      for (const { start, end, m } of each(/(?<!\d)\d{12}(?!\d)/, text)) {
        const d = m[0];
        if (!/^[2-9]/.test(d)) continue;
        if (verhoeffValid(d)) hits.push({ category: 'aadhaar', start, end, confidence: 0.95 });
        // One misread digit breaks the checksum; a nearby Aadhaar label is enough to mask it anyway.
        else if (ctx.hint('aadhaar', start)) hits.push({ category: 'aadhaar', start, end, confidence: 0.7 });
      }
      for (const { start, end, m } of each(/(?<!\d)\d{16}(?!\d)/, text)) {
        if (verhoeffValid(m[0])) hits.push({ category: 'aadhaar', start, end, confidence: 0.85 });
        else if (ctx.hint('aadhaar', start)) hits.push({ category: 'aadhaar', start, end, confidence: 0.7 });
      }
    } else {
      // Already-masked numbers still carry the last four digits.
      for (const { start, end } of each(/(?<![\p{L}\d])(?:[Xx*•●]{4}[ -]?){2,3}\d{4}(?!\d)/u, text)) {
        hits.push({ category: 'aadhaar', start, end, confidence: 0.8 });
      }
    }
    return hits;
  },
};
