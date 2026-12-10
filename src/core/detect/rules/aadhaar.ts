import { verhoeffValid } from '../validators/verhoeff';
import { each, type Rule, type RuleHit } from './types';

// 12-digit Aadhaar (first digit 2-9, Verhoeff), 16-digit Virtual ID, and the masked "XXXX XXXX 1234" form.
// With no context only a number that passes both checks counts. On a page recognised as an Aadhaar card, or
// right after an Aadhaar / UID / VID label, any 12 digits (4-4-4) or 16 digits (4-4-4-4) count: specimen
// cards carry numbers like 0000 1111 2222 that no checksum accepts, and one misread digit breaks Verhoeff.
export const aadhaar: Rule = {
  id: 'aadhaar',
  views: ['digits', 'line'],
  find(text, view, ctx) {
    const hits: RuleHit[] = [];
    const onCard = ctx.docTypes.has('aadhaar-front') || ctx.docTypes.has('aadhaar-back');
    if (view === 'digits') {
      for (const { start, end, m } of each(/(?<!\d)\d{12}(?!\d)/, text)) {
        const d = m[0];
        const labelled = ctx.hint('aadhaar', start);
        if (/^[2-9]/.test(d) && verhoeffValid(d)) hits.push({ category: 'aadhaar', start, end, confidence: 0.95 });
        else if (labelled) hits.push({ category: 'aadhaar', start, end, confidence: 0.7 });
        else if (onCard) hits.push({ category: 'aadhaar', start, end, confidence: 0.6 });
      }
      for (const { start, end, m } of each(/(?<!\d)\d{16}(?!\d)/, text)) {
        if (verhoeffValid(m[0])) hits.push({ category: 'aadhaar', start, end, confidence: 0.85 });
        else if (ctx.hint('aadhaar', start)) hits.push({ category: 'aadhaar', start, end, confidence: 0.7 });
        else if (onCard) hits.push({ category: 'aadhaar', start, end, confidence: 0.6 });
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
