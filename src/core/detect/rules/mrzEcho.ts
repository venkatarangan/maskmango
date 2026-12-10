// MRZ echo. A passport prints its holder's number, names and date of birth twice: in the readable zone and
// in the machine readable lines. OCR often reads the MRZ well and the printed copy badly (or the other way
// round), so what the MRZ says is searched for everywhere on the page, tolerating a character or two of OCR
// error, and the finding categories come from the MRZ field. Pure; works on the page's lines.
import type { Finding, Word } from '../types';
import type { Line } from '../text';
import { levenshtein, ocrDistance, substitutionCost } from '../fuzzy';
import type { MrzData } from './mrz';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const lettersOf = (t: string) => t.toUpperCase().replace(/[^\p{L}]/gu, '');

/**
 * Words that are the printing of a document, not a person: field labels, header words, countries, and the little
 * words between them. A name look-alike among them (INDIRA / INDIA, BARTH / BIRTH) is never the person, and a
 * header phrase ("REPUBLIC OF INDIA") is never part of a name however capital its letters are.
 */
const HEADER_WORDS = new Set(
  (
    'REPUBLIC OF INDIA INDIAN PASSPORT PASSEPORT PASAPORTE TYPE CODE COUNTRY SURNAME SUR NOM APELLIDOS GIVEN NAME NAMES PRENOMS NOMBRES SEX SEXE GENDER MALE FEMALE ' +
    'NATIONALITY NATIONALITE NACIONALIDAD DATE BIRTH NAISSANCE NACIMIENTO PLACE LIEU LUGAR ISSUE ISSUED DELIVRE EXPIRY EXPIRATION EXPIRES VALID AUTHORITY AUTORITE ' +
    'HOLDER SIGNATURE FATHER MOTHER SPOUSE LEGAL GUARDIAN OLD NEW FILE NO NUMBER NUM ADDRESS PIN CITIZEN CITIZENSHIP PERSONAL NATIONAL IDENTITY CARD ' +
    'DRIVING LICENCE LICENSE GOVERNMENT GOVT MINISTRY EXTERNAL AFFAIRS REGIONAL OFFICE UNITED STATES AMERICA KINGDOM GREAT BRITAIN NORTHERN IRELAND CANADA AUSTRALIA ' +
    'OF THE AND FOR FROM WITH PAGE MACHINE READABLE ZONE DOB DOI DOE POB ' +
    'MR MRS MS DR'
  ).split(' '),
);

const isHeaderWord = (t: string) => HEADER_WORDS.has(t.toUpperCase().replace(/[^\p{L}]/gu, ''));

/**
 * Is `word` (letters and digits, upper case) the MRZ name token as OCR may have read it? A name of up to four
 * letters must be exact; a longer one may be one edit away (look-alike swaps are cheap) if it starts with the same
 * letter, so a short name cannot match another word and an unrelated word cannot match by length alone.
 */
function nameMatches(word: string, token: string): boolean {
  if (word === token) return true;
  if (token.length <= 4) return false;
  if (Math.abs(word.length - token.length) > 1) return false;
  if (substitutionCost(word[0], token[0]) > 0.5) return false;
  return ocrDistance(word, token) <= 1;
}

/** Digits of a text as OCR may have misread them: look-alike letters turned into digits, everything else dropped. */
function digitsLoosely(t: string): string {
  let out = '';
  for (const c of t.toUpperCase()) {
    if (c >= '0' && c <= '9') out += c;
    else if (c === 'O' || c === 'Q' || c === 'D') out += '0';
    else if (c === 'I' || c === 'L' || c === '|') out += '1';
    else if (c === 'Z') out += '2';
    else if (c === 'S') out += '5';
    else if (c === 'G') out += '6';
    else if (c === 'B') out += '8';
  }
  return out;
}

/** The printed forms of a YYMMDD date as digit strings (both centuries; day-month-year order). */
export function dobTargets(yymmdd: string): string[] {
  const yy = yymmdd.slice(0, 2);
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  return ['19', '20'].map((c) => `${dd}${mm}${c}${yy}`);
}

const isCapsWord = (w: Word) => {
  const l = lettersOf(w.text);
  return l.length >= 2 && w.text.replace(/[^\p{L}]/gu, '') === w.text.replace(/[^\p{L}]/gu, '').toUpperCase() && !/\d/.test(w.text);
};

export function mrzEcho(lines: Line[], data: MrzData[], enabled: (category: string) => boolean): Finding[] {
  const skip = new Set(data.flatMap((d) => d.lines));
  const findings: Finding[] = [];
  const nameTokens = new Set<string>();
  const numbers = new Set<string>();
  const dobs = new Set<string>();
  for (const d of data) {
    for (const t of [...(d.surname ? d.surname.split(' ') : []), ...d.given]) if (t.length >= 3) nameTokens.add(t);
    if (d.docNumber && d.docNumber.length >= 6) numbers.add(d.docNumber.toUpperCase());
    if (d.dob) for (const t of dobTargets(d.dob)) dobs.add(t);
  }
  if (!nameTokens.size && !numbers.size && !dobs.size) return findings;

  lines.forEach((line, li) => {
    if (skip.has(li)) return;
    const words = line.words;
    const claimed = new Set<number>();

    // Date of birth: a word, or two or three words that together read as the date (31 12 1990, 31 DEC 1990).
    if (dobs.size && enabled('dob')) {
      for (let size = 1; size <= 3; size++) {
        for (let i = 0; i + size <= words.length; i++) {
          const win = words.slice(i, i + size);
          if (win.some((_, k) => claimed.has(i + k))) continue;
          const text = win.map((w) => w.text).join(' ');
          let digits = digitsLoosely(text);
          if (size === 3) {
            const mon = MONTHS.indexOf(lettersOf(win[1].text).slice(0, 3));
            if (mon >= 0) digits = digitsLoosely(win[0].text) + String(mon + 1).padStart(2, '0') + digitsLoosely(win[2].text);
          }
          if (digits.length < 7 || digits.length > 9) continue;
          if ([...dobs].some((t) => levenshtein(digits, t, 1) <= 1)) {
            win.forEach((_, k) => claimed.add(i + k));
            findings.push({ category: 'dob', wordIds: win.map((w) => w.id), source: 'rule', confidence: 0.85 });
          }
        }
      }
    }

    // Document number: one word of about the right length, within an edit (look-alikes are cheap), or two words
    // close together that are (a faint print read in pieces: "F064" "196").
    if (numbers.size && enabled('passport')) {
      const close = Math.max(8, line.height * 1.5);
      const clean = (w: Word) => w.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const isNumber = (t: string) => [...numbers].some((n) => Math.abs(t.length - n.length) <= 1 && ocrDistance(t, n) <= 1);
      words.forEach((w, i) => {
        if (claimed.has(i)) return;
        const t = clean(w);
        if (t.length < 6 || t.length > 11 || !isNumber(t)) return;
        claimed.add(i);
        findings.push({ category: 'passport', wordIds: [w.id], source: 'rule', confidence: 0.85 });
      });
      for (let i = 0; i + 1 < words.length; i++) {
        if (claimed.has(i) || claimed.has(i + 1)) continue;
        const a = clean(words[i]);
        const b = clean(words[i + 1]);
        if (a.length < 2 || b.length < 2 || !/\d/.test(a + b)) continue;
        if (words[i + 1].bbox.x - (words[i].bbox.x + words[i].bbox.w) > close) continue;
        const t = a + b;
        if (t.length < 6 || t.length > 11 || !isNumber(t)) continue;
        claimed.add(i).add(i + 1);
        findings.push({ category: 'passport', wordIds: [words[i].id, words[i + 1].id], source: 'rule', confidence: 0.8 });
      }
    }

    // Names: a word close to a name in the MRZ marks its whole run of capital-letter words (a father's name
    // shares the surname and a given name, but has words of its own).
    if (nameTokens.size && enabled('name')) {
      const hit = words.map((w, i) => {
        if (claimed.has(i)) return false;
        // letters, plus up to two digits OCR may have read for look-alike letters (ER1KSSON)
        const l = w.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (l.length < 3 || (l.match(/\d/g) ?? []).length > 2 || lettersOf(w.text).length < 3) return false;
        if (isHeaderWord(w.text)) return false;
        for (const t of nameTokens) if (nameMatches(l, t)) return true;
        return false;
      });
      const gapMax = Math.max(8, line.height * 1.5);
      for (let i = 0; i < words.length; i++) {
        if (!hit[i]) continue;
        let a = i;
        let b = i;
        while (a > 0 && isCapsWord(words[a - 1]) && !isHeaderWord(words[a - 1].text) && !claimed.has(a - 1) && words[a].bbox.x - (words[a - 1].bbox.x + words[a - 1].bbox.w) <= gapMax) a--;
        while (b < words.length - 1 && isCapsWord(words[b + 1]) && !isHeaderWord(words[b + 1].text) && !claimed.has(b + 1) && words[b + 1].bbox.x - (words[b].bbox.x + words[b].bbox.w) <= gapMax) b++;
        for (let k = a; k <= b; k++) claimed.add(k);
        i = b;
        findings.push({ category: 'name', wordIds: words.slice(a, b + 1).map((w) => w.id), source: 'rule', confidence: 0.8 });
      }
    }
  });
  return findings;
}
