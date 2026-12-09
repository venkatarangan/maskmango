// Machine readable zone of a passport or ID card: two or three lines of A-Z, 0-9 and "<", 30-44
// characters each. The whole lines are masked. ICAO 9303 check digits raise confidence where the
// OCR read them cleanly.
import type { Finding } from '../types';
import type { Line } from '../text';
import { checkTd1Line1, checkTd2Line2, checkTd3Line2 } from '../validators/mrz-check';

const CHARSET = /^[A-Z0-9<]+$/;
const FIRST_LINE = /^[PVIA][A-Z<]<[A-Z]{3}/; // "P<IND..."

function compact(line: Line): string {
  return line.words
    .map((w) => w.text)
    .join('')
    .replace(/[«‹›]/g, '<')
    .replace(/\s+/g, '')
    .toUpperCase();
}

/**
 * OCR reads the "<" filler badly (often as K, L or a run of other capitals), so lengths are loose:
 * what counts is the alphabet, several "<" or the "P<IND" start, and neighbouring lines like it.
 */
const looksLikeMrz = (c: string) => c.length >= 25 && c.length <= 60 && CHARSET.test(c) && ((c.match(/</g)?.length ?? 0) >= 5 || FIRST_LINE.test(c));

export function findMrz(lines: Line[]): Finding[] {
  const comp = lines.map(compact);
  const used = new Set<number>();
  const findings: Finding[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i) || !looksLikeMrz(comp[i])) continue;
    let a = i;
    let b = i;
    while (a > 0 && looksLikeMrz(comp[a - 1]) && !used.has(a - 1) && b - a < 2) a--;
    while (b < lines.length - 1 && looksLikeMrz(comp[b + 1]) && b - a < 2) b++;
    const count = b - a + 1;
    const group = comp.slice(a, b + 1);
    let confidence: number;
    if (count >= 2) {
      const last = group[group.length - 1];
      const r = count === 3 && last.length === 30 ? checkTd1Line1(group[0]) : last.length === 44 ? checkTd3Line2(last) : checkTd2Line2(last);
      confidence = r.checked > 0 && r.valid >= Math.ceil(r.checked / 2) ? 0.99 : 0.85;
    } else if (FIRST_LINE.test(group[0])) {
      confidence = 0.7; // a lone first line: "P<IND..."
    } else continue;
    const wordIds: number[] = [];
    for (let k = a; k <= b; k++) {
      used.add(k);
      wordIds.push(...lines[k].words.map((w) => w.id));
    }
    findings.push({ category: 'passport', wordIds, source: 'rule', confidence });
  }
  return findings;
}
