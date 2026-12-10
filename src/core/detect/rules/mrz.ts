// Machine readable zone of a passport, visa or ID card: two or three lines of A-Z, 0-9 and "<", 30-44
// characters each. The whole lines are masked, and what they say (number, names, date of birth) is parsed so
// that the same values printed elsewhere on the page can be found (see mrzEcho.ts). ICAO 9303 check digits
// raise confidence where the OCR read them cleanly.
//
// OCR reads these lines badly: "<" turns into K, L, C, ( or a run of capitals, characters are dropped or
// doubled, 0/O and 1/I swap. So a line counts as MRZ either by its alphabet and fillers, or by its
// STRUCTURE (a TD3 second line: number, check digit, nationality, date, check digit, sex, date ...) which is
// matched tolerantly, and a candidate next to another candidate is taken as the pair.
import type { Finding } from '../types';
import type { Line } from '../text';
import { checkTd1Line1, checkTd2Line2, checkTd3Line2 } from '../validators/mrz-check';

const CHARSET = /^[A-Z0-9<]+$/;
/** "P<IND...": document type, filler or subtype letter, three-letter country. */
export const FIRST_LINE = /^[PVIA][A-Z<][A-Z]{3}/;

/** What OCR makes of the "<" filler besides K, L and a run of capitals. */
const FILLER_LOOKALIKES = /[«‹›(\[{¢]/g;

/** A speck OCR read beside the line ("~", "|", "."): nothing of the MRZ alphabet in it. */
const speck = (t: string) => !/[A-Za-z0-9<«‹›(\[{¢]/.test(t);

function compact(line: Line): string {
  return line.words
    .map((w) => w.text)
    .filter((t) => !speck(t))
    .join('')
    .replace(FILLER_LOOKALIKES, '<')
    .replace(/\s+/g, '')
    .toUpperCase();
}

/**
 * OCR reads the "<" filler badly (often as K, L or a run of other capitals), so lengths are loose:
 * what counts is the alphabet, several "<" or the "P<IND" start, and neighbouring lines like it.
 */
const fillers = (c: string) => c.match(/</g)?.length ?? 0;
/** A first line: "P<IND..." (type, filler, country), or the same start with OCR's own idea of the second character and several fillers. */
const startsLikeFirstLine = (c: string) => /^[PVIA]<[A-Z]{3}/.test(c) || (FIRST_LINE.test(c) && fillers(c) >= 3);
const looksLikeMrz = (c: string) => c.length >= 25 && c.length <= 60 && CHARSET.test(c) && (fillers(c) >= 5 || startsLikeFirstLine(c));

/** Garbage that stands in for runs of "<": a few filler-like characters in a row. */
const FILLER_RUN = /[<KLC]{4,}/;

/**
 * A line that is probably an MRZ line read badly: 30 or more characters, mostly one long token (not a
 * sentence in capitals), at least 70% of it in the MRZ alphabet, with a run of filler-like characters.
 * Not enough alone: it needs a neighbour like it or a passport context (see analyseMrz).
 */
function looksLikeGarbledMrz(line: Line): boolean {
  const raw = line.words
    .map((w) => w.text)
    .filter((t) => !speck(t))
    .join('')
    .replace(FILLER_LOOKALIKES, '<')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (raw.length < 30 || raw.length > 60) return false;
  const longest = Math.max(...line.words.filter((w) => !speck(w.text)).map((w) => w.text.length));
  if (longest < raw.length * 0.8) return false;
  const inAlphabet = [...raw].filter((ch) => /[A-Z0-9<]/.test(ch)).length;
  if (inAlphabet < raw.length * 0.7) return false;
  return FILLER_RUN.test(raw.replace(/[^A-Z0-9<]/g, '<'));
}

const PASSPORT_CONTEXT = /passport|republic|pasaporte|nationality|surname|given\s+names?|date\s+of\s+(?:birth|expiry)/i;

// ---- look-alike repair ----

const DIGIT_FIX: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8' };
const LETTER_FIX: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '8': 'B', '6': 'G' };

/** The digit a character stands for in a numeric slot (O -> 0 ...), or null. */
const digitOf = (c: string): string | null => (/\d/.test(c) ? c : (DIGIT_FIX[c] ?? null));
/** The letter a character stands for in an alphabetic slot (0 -> O ...), or null. */
const letterOf = (c: string): string | null => (/[A-Z<]/.test(c) ? c : (LETTER_FIX[c] ?? null));
/** The slot's digits with look-alikes repaired; characters that cannot be digits become "?" and are counted. */
const slotDigits = (s: string): { out: string; bad: number } => {
  let out = '';
  let bad = 0;
  for (const c of s) {
    const d = digitOf(c);
    if (d === null) {
      bad++;
      out += '?';
    } else out += d;
  }
  return { out, bad };
};
const digitsOf = (s: string): string | null => {
  const r = slotDigits(s);
  return r.bad ? null : r.out;
};

/** YYMMDD with a real month and day (the year is anything). */
const validDate = (d: string) => /^\d{6}$/.test(d) && +d.slice(2, 4) >= 1 && +d.slice(2, 4) <= 12 && +d.slice(4, 6) >= 1 && +d.slice(4, 6) <= 31;

// ---- TD3 second line, by structure ----

export interface Td3Line2 {
  /** Slots that did not fit (0 = perfect). */
  mismatches: number;
  /** Characters the line is shorter (-) or longer (+) than a clean one in front of the nationality. */
  shift: number;
  docNumber: string;
  nationality: string;
  /** YYMMDD, look-alikes repaired. */
  dob: string;
  expiry: string;
}

/**
 * Does this compact string have the shape of a passport MRZ second line? Positions after the number are
 * tried at a shift of -2..+2 (OCR drops and doubles characters), look-alikes are repaired per slot, and up to
 * three slots of the 18 checked may be wrong.
 */
export function matchTd3Line2(s: string): Td3Line2 | null {
  if (s.length < 38 || s.length > 50 || !CHARSET.test(s)) return null;
  // Real digits do most of the work: a sentence in capitals has none, however many letters could pass for digits.
  if ((s.match(/\d/g)?.length ?? 0) < 14) return null;
  let best: Td3Line2 | null = null;
  for (let shift = -2; shift <= 2; shift++) {
    const base = 10 + shift;
    if (base < 7 || base + 18 > s.length) continue;
    let bad = 0;
    for (let i = base; i < base + 3; i++) if (letterOf(s[i]) === null) bad++;
    const dobSlot = slotDigits(s.slice(base + 3, base + 9));
    const expSlot = slotDigits(s.slice(base + 11, base + 17));
    const dob = dobSlot.out;
    const exp = expSlot.out;
    bad += dobSlot.bad + expSlot.bad;
    if (digitOf(s[base + 9]) === null) bad++;
    if (digitOf(s[base + 17]) === null) bad++;
    if (!/[MFX<]/.test(s[base + 10])) bad++;
    if (!dobSlot.bad && !validDate(dob)) bad++;
    if (!expSlot.bad && !validDate(exp)) bad++;
    if (bad > 3) continue;
    if (!best || bad < best.mismatches || (bad === best.mismatches && Math.abs(shift) < Math.abs(best.shift))) {
      best = {
        mismatches: bad,
        shift,
        docNumber: s.slice(0, base - 1).replace(/</g, ''),
        nationality: [...s.slice(base, base + 3)].map((c) => letterOf(c) ?? c).join(''),
        dob: dobSlot.bad ? '' : dob,
        expiry: expSlot.bad ? '' : exp,
      };
    }
  }
  return best;
}

// ---- what an MRZ says ----

export interface MrzData {
  format: 'TD1' | 'TD2' | 'TD3' | 'unknown';
  /** Indices (into the page's lines) of the MRZ lines. */
  lines: number[];
  docNumber?: string;
  surname?: string;
  given: string[];
  /** YYMMDD */
  dob?: string;
  nationality?: string;
}

/** "SURNAME<<GIVEN<NAMES<<<<" to its parts. OCR runs of K/L between fillers count as fillers; tokens after the first "<<<" gap are junk. */
export function parseMrzNames(field: string): { surname?: string; given: string[] } {
  let f = field.toUpperCase().replace(/[^A-Z<]/g, '<');
  f = f.replace(/<[KLC]</g, '<<').replace(/<[KLC]</g, '<<');
  const i = f.indexOf('<<');
  const surnameRaw = i < 0 ? f : f.slice(0, i);
  const surname = surnameRaw.split('<').filter((t) => t.length >= 2).join(' ');
  if (i < 0) return { surname: surname || undefined, given: [] };
  const rest = f.slice(i + 2);
  const end = rest.indexOf('<<');
  const given = (end < 0 ? rest : rest.slice(0, end)).split('<').filter((t) => t.length >= 2 && !/^[KLC]{3,}$/.test(t));
  return { surname: surname || undefined, given };
}

function parseGroup(group: string[], indices: number[]): MrzData {
  const lastLen = group[group.length - 1].length;
  const data: MrzData = { format: 'unknown', lines: indices, given: [] };
  if (group.length === 2 && lastLen >= 38 && lastLen <= 50) {
    data.format = 'TD3';
    Object.assign(data, parseMrzNames(group[0].slice(5)));
    const l2 = matchTd3Line2(group[1]);
    if (l2) {
      data.docNumber = l2.docNumber || undefined;
      data.dob = l2.dob || undefined;
      data.nationality = l2.nationality;
    }
  } else if (group.length === 2 && lastLen >= 32 && lastLen <= 40) {
    data.format = 'TD2';
    Object.assign(data, parseMrzNames(group[0].slice(5)));
    const l2 = group[1];
    data.docNumber = l2.slice(0, 9).replace(/</g, '') || undefined;
    const dob = digitsOf(l2.slice(13, 19));
    if (dob && validDate(dob)) data.dob = dob;
  } else if (group.length === 3) {
    data.format = 'TD1';
    Object.assign(data, parseMrzNames(group[2]));
    data.docNumber = group[0].slice(5, 14).replace(/</g, '') || undefined;
    const dob = digitsOf(group[1].slice(0, 6));
    if (dob && validDate(dob)) data.dob = dob;
  }
  return data;
}

export interface MrzAnalysis {
  findings: Finding[];
  data: MrzData[];
}

export function analyseMrz(lines: Line[]): MrzAnalysis {
  const comp = lines.map(compact);
  const strict = comp.map(looksLikeMrz);
  const garbled = lines.map((l, i) => !strict[i] && looksLikeGarbledMrz(l));
  // A passport second line recognised by its structure; and a first line by its start ("P<IND...").
  const td3 = comp.map((c, i) => (!strict[i] && !garbled[i] ? matchTd3Line2(c) : null));
  const first = comp.map((c, i) => !strict[i] && !garbled[i] && !td3[i] && c.length >= 30 && c.length <= 56 && CHARSET.test(c) && /^P</.test(c) && FIRST_LINE.test(c));
  const candidate = (i: number) => strict[i] || garbled[i] || td3[i] !== null || first[i];
  const used = new Set<number>();
  const findings: Finding[] = [];
  const data: MrzData[] = [];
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
    const structural = group.some((_, k) => td3[a + k] !== null);
    if (count >= 2) {
      const last = group[group.length - 1];
      const r = count === 3 && last.length === 30 ? checkTd1Line1(group[0]) : last.length === 44 ? checkTd3Line2(last) : checkTd2Line2(last);
      confidence = allStrict ? (r.checked > 0 && r.valid >= Math.ceil(r.checked / 2) ? 0.99 : 0.85) : structural && r.checked > 0 && r.valid >= Math.ceil(r.checked / 2) ? 0.95 : 0.85;
      if (!allStrict && !structural) confidence = 0.8;
    } else if (strict[a] && startsLikeFirstLine(group[0])) {
      confidence = 0.7; // a lone first line: "P<IND..."
    } else if (td3[a] && td3[a]!.mismatches <= 1) {
      confidence = 0.7; // a lone second line with the passport structure
    } else if (/^P/.test(group[0]) && lines.slice(Math.max(0, a - 10), a + 1).some((l) => PASSPORT_CONTEXT.test(l.words.map((w) => w.text).join(' ')))) {
      confidence = 0.65; // a lone first line starting with P (filler possibly read badly), with passport words just above it
    } else continue;
    const wordIds: number[] = [];
    const indices: number[] = [];
    for (let k = a; k <= b; k++) {
      used.add(k);
      indices.push(k);
      wordIds.push(...lines[k].words.map((w) => w.id));
    }
    findings.push({ category: 'passport', wordIds, source: 'rule', confidence, field: 'mrz' });
    data.push(parseGroup(group, indices));
  }
  return { findings, data };
}

export function findMrz(lines: Line[]): Finding[] {
  return analyseMrz(lines).findings;
}
