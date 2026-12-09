import { each, type Rule, type RuleHit } from './types';

/** Area 000, 666 and 900-999, group 00 and serial 0000 are never issued. */
export function ssnPlausible(area: string, group: string, serial: string): boolean {
  const a = Number(area);
  return a !== 0 && a !== 666 && a < 900 && Number(group) !== 0 && Number(serial) !== 0;
}

// US Social Security number. With dashes it is recognised alone; plain 9 digits need an SSN label.
export const ssn: Rule = {
  id: 'ssn',
  views: ['line', 'digits'],
  find(text, view, ctx) {
    const hits: RuleHit[] = [];
    if (view === 'line') {
      for (const { start, end, m } of each(/(?<![\d-])(\d{3})-(\d{2})-(\d{4})(?![\d-])/, text)) {
        if (ssnPlausible(m[1], m[2], m[3])) hits.push({ category: 'ssn', start, end, confidence: ctx.hint('ssn', start) ? 0.95 : 0.8 });
      }
    } else {
      for (const { start, end, m } of each(/(?<!\d)(\d{3})(\d{2})(\d{4})(?!\d)/, text)) {
        if (ctx.hint('ssn', start) && ssnPlausible(m[1], m[2], m[3])) hits.push({ category: 'ssn', start, end, confidence: 0.9 });
      }
    }
    return hits;
  },
};
