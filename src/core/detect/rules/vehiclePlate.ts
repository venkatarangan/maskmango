import { each, fixByShape, type Rule, type RuleHit } from './types';

// Indian vehicle registration numbers as read from a plate or a document line:
//   state + district + series + number     MH 12 AB 1234, TN63B L2058 (two-line plates read as one), DL 1C 4567
//   Bharat series                          22 BH 1234 AA
// Spaces and hyphens between the parts are optional. OCR look-alikes (O/0, I/1, S/5, B/8, Z/2) are fixed by position.

/** RTO state and union-territory codes (including retired ones that still show on old plates). */
const STATES = new Set(
  'AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS UA UK UP WB'.split(' '),
);

const CANDIDATE = /(?<![A-Za-z0-9])[A-Za-z0-9]{2}[\s-]?[A-Za-z0-9]{1,2}[\s-]?[A-Za-z0-9]{0,3}[\s-]?[A-Za-z0-9]{4}(?![A-Za-z0-9])/;
const BH = /(?<![A-Za-z0-9])[A-Za-z0-9]{2}[\s-]?BH[\s-]?[A-Za-z0-9]{4}[\s-]?[A-Za-z0-9]{1,2}(?![A-Za-z0-9])/i;

/** The shapes tried for a compact candidate: state (2 letters), district (1-2 digits), series (0-3 letters), number (4 digits). */
function shapes(len: number): string[] {
  const out: string[] = [];
  for (let d = 1; d <= 2; d++) {
    for (let s = 0; s <= 3; s++) {
      if (2 + d + s + 4 === len) out.push('L'.repeat(2) + 'D'.repeat(d) + 'L'.repeat(s) + 'D'.repeat(4));
    }
  }
  return out;
}

/** The registration a candidate reads as, or null; `fixes` is how many characters had to be corrected (the reading needing the fewest wins). */
export function readRegistration(candidate: string): { text: string; fixes: number } | null {
  const compact = candidate.replace(/[\s-]/g, '').toUpperCase();
  let best: { text: string; fixes: number } | null = null;
  for (const shape of shapes(compact.length)) {
    const fixed = fixByShape(compact, shape);
    let fixes = 0;
    for (let i = 0; i < compact.length; i++) if (compact[i] !== fixed.text[i]) fixes++;
    const districtLen = shape.match(/D/g)!.length - 4;
    const re = new RegExp(`^[A-Z]{2}\\d{${districtLen}}[A-Z]{${shape.match(/L/g)!.length - 2}}\\d{4}$`);
    if (!re.test(fixed.text) || !STATES.has(fixed.text.slice(0, 2)) || fixes > 2) continue;
    // A district of 00 does not exist; neither does a number of 0000.
    if (/^0+$/.test(fixed.text.slice(2, 2 + districtLen)) || fixed.text.endsWith('0000')) continue;
    if (!best || fixes < best.fixes) best = { text: fixed.text, fixes };
  }
  return best;
}

export const vehiclePlate: Rule = {
  id: 'vehiclePlate',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const { start, end, m } of each(CANDIDATE, text)) {
      const read = readRegistration(m[0]);
      if (!read) continue;
      const hint = ctx.hint('plate', start);
      hits.push({ category: 'vehicle_plate', start, end, confidence: hint ? 0.95 : read.fixes ? 0.65 : 0.8 });
    }
    for (const { start, end, m } of each(BH, text)) {
      const compact = m[0].replace(/[\s-]/g, '').toUpperCase();
      const year = fixByShape(compact.slice(0, 2), 'DD').text;
      const rest = fixByShape(compact.slice(4), compact.length === 10 ? 'DDDDL' : 'DDDDLL').text;
      if (/^\d{2}$/.test(year) && /^\d{4}[A-Z]{1,2}$/.test(rest) && !hits.some((h) => h.start < end && start < h.end)) {
        hits.push({ category: 'vehicle_plate', start, end, confidence: ctx.hint('plate', start) ? 0.95 : 0.8 });
      }
    }
    return hits;
  },
};
