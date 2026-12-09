import { findPhoneNumbersInText, type CountryCode } from 'libphonenumber-js/max';
import { each, type Rule, type RuleHit } from './types';

// Phone numbers: libphonenumber-js over the line text (any country, "+91 98765 43210", "(555) 010-0000"),
// plus an Indian mobile pattern over the digit-joined text ("98765 43210").
export const phone: Rule = {
  id: 'phone',
  views: ['line', 'digits'],
  find(text, view, ctx) {
    const hits: RuleHit[] = [];
    if (view === 'line') {
      let found: ReturnType<typeof findPhoneNumbersInText> = [];
      try {
        found = findPhoneNumbersInText(text, { defaultCountry: ctx.region as CountryCode });
      } catch {
        /* an unknown region or odd text: fall through to the patterns */
      }
      for (const f of found) {
        const digits = f.number.nationalNumber.length;
        if (digits < 8 || !f.number.isValid()) continue;
        hits.push({ category: 'phone', start: f.startsAt, end: f.endsAt, confidence: ctx.hint('phone', f.startsAt) ? 0.92 : 0.8 });
      }
    } else {
      for (const { start, end } of each(/(?<!\d)(?:91|0)?[6-9]\d{9}(?!\d)/, text)) {
        hits.push({ category: 'phone', start, end, confidence: ctx.hint('phone', start) ? 0.9 : 0.65 });
      }
      for (const { start, end } of each(/(?<!\d)\d{8,13}(?!\d)/, text)) {
        if (ctx.hint('phone', start) && !hits.some((h) => h.start < end && start < h.end)) hits.push({ category: 'phone', start, end, confidence: 0.75 });
      }
    }
    return hits;
  },
};
