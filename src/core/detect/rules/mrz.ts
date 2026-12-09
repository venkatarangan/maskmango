// Machine readable zone of a passport or ID card: two or three lines of A-Z, 0-9 and "<", 30-44
// characters each. The whole lines are masked. ICAO 9303 check digits raise confidence where the
// OCR read them cleanly.
import type { Finding } from '../types';
import type { Line } from '../text';
import { checkTd1Line1, checkTd2Line2, checkTd3Line2 } from '../validators/mrz-check';

const CHARSET = /^[A-Z0-9<]+$/;
const FIRST_LINE = /^[PVIA][A-Z<]<[A-Z]{3}/; // "P<IND..."

/** What OCR makes of the "<" filler besides K, L and a run of capitals. */
const FILLER_LOOKALIKES = /[«‹›(\[{¢]/g;

function compact(line: Line): string {
  return line.words
    .map((w) => w.text)
    .join('')
    .replace(FILLER_LOOKALIKES, '<')
    .replace(/\s+/g, '')
    .toUpperCase();
}

/**
 * OCR reads the "<" filler badly (often as K, L or a run of other capitals), so lengths are loose:
 * what counts is the alphabet, several "<" or the "P<IND" start, and neighbouring lines like it.
 */
const looksLikeMrz = (c: string) => c.length >= 25 && c.length <= 60 && CHARSET.test(c) && ((c.match(/</g)?.length ?? 0) >= 5 || FIRST_LINE.test(c));

/** Garbage that stands in for runs of "<": a few filler-like characters in a row. */
const FILLER_RUN = /[<KLC]{4,}/;

/**
 * A line that is probably an MRZ line read badly: 30 or more characters, mostly one long token (not a
 * sentence in capitals), at least 70% of it in the MRZ alphabet, with a run of filler-like characters.
 * Not enough alone: it needs a neighbour like it or a passport context (see findMrz).
 */
function looksLikeGarbledMrz(line: Line): boolean {
  const raw = line.words
    .map((w) => w.text)
    .join('')
    .replace(FILLER_LOOKALIKES, '<')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (raw.length < 30 || raw.length > 60) return false;
  const longest = Math.max(...line.words.map((w) => w.text.length));
  if (longest < raw.length * 0.8) return false;
  const inAlphabet = [...raw].filter((ch) => /[A-Z0-9<]/.test(ch)).length;
  if (inAlphabet < raw.length * 0.7) return false;
  return FILLER_RUN.test(raw.replace(/[^A-Z0-9<]/g, '<'));
}

const PASSPORT_CONTEXT = /passport|republic|pasaporte|nationality|surname|given\s+names?|date\s+of\s+(?:birth|expiry)/i;

export function findMrz(lines: Line[]): Finding[] {
  const comp = lines.map(compact);
  const strict = comp.map(looksLikeMrz);
  const garbled = lines.map((l, i) => !strict[i] && looksLikeGarbledMrz(l));
  const candidate = (i: number) => strict[i] || garbled[i];
  const used = new Set<number>();
  const findings: Finding[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i) || !candidate(i)) continue;
    let a = i;
    let b = i;
    while (a > 0 && candidate(a - 1) && !used.has(a - 1) && b - a < 2) a--;
    while (b < lines.length - 1 && candidate(b + 1) && b - a < 2) b++;
    const count = b - a + 1;
    const group = comp.slice(a, b + 1);
    let confidence: number;
    const allStrict = group.every((_, k) => strict[a + k]);
    if (count >= 2) {
      const last = group[group.length - 1];
      const r = count === 3 && last.length === 30 ? checkTd1Line1(group[0]) : last.length === 44 ? checkTd3Line2(last) : checkTd2Line2(last);
      confidence = allStrict ? (r.checked > 0 && r.valid >= Math.ceil(r.checked / 2) ? 0.99 : 0.85) : 0.8;
    } else if (strict[a] && FIRST_LINE.test(group[0])) {
      confidence = 0.7; // a lone first line: "P<IND..."
    } else if (/^P/.test(group[0]) && lines.slice(Math.max(0, a - 10), a + 1).some((l) => PASSPORT_CONTEXT.test(l.words.map((w) => w.text).join(' ')))) {
      confidence = 0.65; // a lone first line starting with P (filler possibly read badly), with passport words just above it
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
