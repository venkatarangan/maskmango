// Card templates: recognise the kind of document, then apply layout rules that labels alone cannot express
// (a name printed above the date of birth, the first lines below a header).
//
// A document is recognised by its header words (matched loosely: OCR garbles a letter or two) OR by its
// STRUCTURE, because on low-resolution scans and phone photos the header is often unreadable while the
// numbers and the layout survive: an MRZ means a passport, a 4-4-4 number with a date and a gender word means
// the front of an Aadhaar card, a relation prefix (S/O) with a PIN code and a 4-4-4 number means its back, a
// PAN-shaped token with tax-department words means a PAN card.
// Everything here is data plus small interpreters, so adding a card means adding an entry.
import type { BBox, Finding, Word } from '../types';
import { valueAfter, type LabelIndex, type LabelOcc } from '../labels/engine';
import type { CategoryId } from '../types';
import { genderWordsPattern, regionalLabels } from '../labels/regional';
import { normaliseText } from '../normalise';
import { fuzzyIncludes, ocrDistance, squashLoose } from '../fuzzy';
import { numericForm, wordsInRange, type Line, type TextView } from '../text';
import { tightWords } from '../boxes';
import { matchTd3Line2 } from '../rules/mrz';
import { verhoeffValid } from '../validators/verhoeff';

/** Date-of-birth wordings in every supported language, as one alternation (spaces match any whitespace). */
const REGIONAL_DOB = regionalLabels.flatMap((r) => r.fields.dob).map((w) => normaliseText(w).replace(/\s+/g, '\\s*')).join('|');
const DOB_ANCHOR = new RegExp(`\\bdob\\b|d\\.o\\.b|year\\s+of\\s+birth|date\\s+of\\s+birth|जन्म|${REGIONAL_DOB}`, 'iu');
/** male / female / transgender in English and every supported language. */
const GENDER_WORD = new RegExp(`(?<![\\p{L}\\p{M}])(?:male|female|transgender|${genderWordsPattern()})(?![\\p{L}\\p{M}])`, 'iu');

export type DocType = 'aadhaar-front' | 'aadhaar-back' | 'pan' | 'passport' | 'voter' | 'ssn-card';

/** What the page is searched for besides its text (the MRZ is found by its own detector). */
export interface DocEvidence {
  mrz?: boolean;
}

/** Lines and their text: all the template detection needs (a LabelIndex fits). */
export interface PageText {
  lines: Line[];
  views: TextView[];
}

/** A line of the page that matches `anchor`: a pattern on its text, or a test on it. */
type Anchor = RegExp | ((text: string) => boolean);
const matches = (anchor: Anchor, text: string) => (typeof anchor === 'function' ? anchor(text) : anchor.test(text));

type TemplateRule =
  /** The line(s) directly above the first line matching `anchor`. */
  | { kind: 'above'; anchor: Anchor; category: CategoryId; maxLines: number }
  /** The first `count` text lines below the header, unless a labelled name was already found. */
  | { kind: 'afterHeader'; header: RegExp; category: CategoryId; count: number; unlessLabelled: boolean }
  /** The value of a label that the general dictionary does not know. */
  | { kind: 'label'; label: RegExp; category: CategoryId; as: 'name' | 'value'; maxWords?: number; includeMatch?: boolean }
  /** An address block that starts at a line matching `start` (inclusive) and runs to the PIN/ZIP line. */
  | { kind: 'addressFrom'; start: RegExp }
  /** An address block that ends at a line holding a PIN code (labelled or not) and reaches up over the lines above it. */
  | { kind: 'addressUpTo'; pin: RegExp; maxLines: number }
  /** The `count` lines right below the first line matching `anchor` (numbers too: a file or passport number), within a normal line gap. */
  | { kind: 'below'; anchor: RegExp; category: CategoryId; count: number; skip?: number; until?: RegExp }
  /**
   * The value printed under a small label that OCR could not read at all (a faint or patterned print): the band
   * between the label's line and the next line, from the label's left edge, as a box. Only when no finding of the
   * category already lies there.
   */
  | { kind: 'fieldBelow'; label: RegExp; category: CategoryId }
  /** A word of a known shape, however faintly read (a passport's file number): `pattern` on its letters and digits, with at least `minDigits` digits. */
  | { kind: 'token'; pattern: RegExp; minDigits: number; category: CategoryId }
  /**
   * A number OCR could only half read (a card's patterned background): a token of `minDigits` or more digits (dashes
   * allowed) is masked as `category`, and with `nameBelow` the line of capitals right under it as the holder's name.
   */
  | { kind: 'numberToken'; category: CategoryId; minDigits: number; nameBelow?: boolean }
  /** A line that holds nothing but a date: on these cards that is the date of birth. */
  | { kind: 'dateLine'; category: CategoryId }
  /** A date anywhere on the card, except on lines that say it is an issue or print date. */
  | { kind: 'dateAnywhere'; category: CategoryId };

export interface Template {
  id: DocType;
  /** Is this page a document of this kind? */
  detect: (facts: PageFacts) => boolean;
  /** Header and boilerplate lines that are never a name. */
  boilerplate: RegExp;
  rules: TemplateRule[];
}

const GOV = /government\s+of\s+india|govt\.?\s+of\s+india|भारत\s*सरकार|unique\s+identification|authority\s+of\s+india|aadhaar|aadhar|आधार|uidai|income\s+tax|permanent\s+account|आयकर|election\s+commission|passport|republic\s+of\s+india/i;
const FIELD_LABELS = /date\s+of\s+birth|\bdob\b|year\s+of\s+birth|signature|father|mother|\bname\b|address|sex|gender|male|female|जन्म|पता|card|number|help@|www\.|\.gov|\.in\b/i;

/** S/O, D/O, W/O, C/O as OCR reads them ("$/0:"). */
export const RELATION_PREFIX = /(?:^|\s)(?:c\s*\/\s*o|s\s*\/\s*o|d\s*\/\s*o|w\s*\/\s*o|\$\s*\/\s*[o0])(?![\p{L}])/iu;
const PIN6 = /(?<!\d)\d{6}(?!\d)|(?<!\d)\d{3}\s\d{3}(?!\d)/;
const DATE_LIKE = /(?<![\d/.-])\d{2}[/.\- ]?\d{2}[/.\- ]?\d{4}(?![\d])/;
/** A date with at least one real separator (a bare run of digits could be a number). */
const DATE_SEPARATED = /(?<![\d/.-])\d{2}(?:[/.\-]\s*\d{2}[/.\- ]?|\s?\d{2}[/.\-])\d{4}(?![\d])/;
const DATE_ONLY = /^[^\p{L}\p{N}]*\d{2}\s*[/.\-]?\s*\d{2}\s*[/.\-]?\s*\d{4}[^\p{L}\p{N}]*$/u;
/** The first label of the passport's back page, as OCR reads it ("Name of Father/Legal Guardian", "Name Father/Legal Guardian"). */
const PASSPORT_BACK = /name\s+(?:of\s+)?(?:father|mother|spouse)|father\s*\/\s*legal\s+guardian/i;
const PAN_TOKEN = /(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/;

// ---- what is on the page ----

export interface PageFacts {
  text: string;
  lines: string[];
  /** Fuzzy keyword test over the page's lines (each line squashed to its letters). */
  has(...keywords: string[]): boolean;
  hasRegex(re: RegExp): boolean;
  mrz: boolean;
  /** A 4-4-4 (or 12 contiguous) digit number: only evidence together with an Aadhaar keyword (any 12-digit order or tracking number looks like it). */
  number444: boolean;
  /** A number written 4-4-4 (or 4-8) with a right Verhoeff check digit, or a specimen's placeholder: evidence on its own (about 1 in 10 for any other number). */
  aadhaarNumber: boolean;
  /** The same, also as one run of 12 digits. */
  aadhaarNumberAny: boolean;
  date: boolean;
  gender: boolean;
  relationPin: boolean;
  /** A six-digit PIN code. */
  pin: boolean;
  panToken: boolean;
  /** A word that reads like a date-of-birth label (DOB, D.O.B, D0B, Date of Birth, Year of Birth ...). Not DOR/DOS: those are other fields on other forms. */
  dobLabel: boolean;
  /** Also DOR (a B read as R): counts next to an Aadhaar word or a valid card number, not alone. */
  dobLabelLoose: boolean;
  /** Number of text lines on the page: an ID card has a handful, a statement or payslip dozens. */
  lineCount: number;
}

/** Does the line carry a 4-4-4 number: three consecutive 4-digit words, 4 + 8 digits, or one 12-digit word? */
function hasNumber444(line: Line): boolean {
  const forms = line.words.map((w) => numericForm(w.text));
  for (let i = 0; i < forms.length; i++) {
    if (forms[i]?.length === 12) return true;
    if (i + 2 < forms.length && forms[i]?.length === 4 && forms[i + 1]?.length === 4 && forms[i + 2]?.length === 4) return true;
    if (i + 1 < forms.length && forms[i]?.length === 4 && forms[i + 1]?.length === 8) return true;
  }
  return false;
}

/** A placeholder specimen cards print instead of a number (0000 0000 0000, 1111 ..., 1234 5678 9012). */
const placeholderNumber = (digits: string) => /^(\d)\1{11}$/.test(digits) || digits === '123456789012';

/**
 * Aadhaar-like numbers on a line: printed in groups (4-4-4 or 4-8) or as one run of 12 digits, with a right Verhoeff
 * check digit or a specimen's placeholder. Grouped ones are the safer evidence (a bare 12-digit run is how order and
 * tracking numbers print): `grouped` is what the back of a card needs, `any` what a front with a date, a gender word
 * and a birth label needs.
 */
function aadhaarNumbersOn(line: Line): { grouped: boolean; any: boolean } {
  const forms = line.words.map((w) => numericForm(w.text));
  const ok = (digits: string) => /^\d{12}$/.test(digits) && (verhoeffValid(digits) || placeholderNumber(digits));
  let grouped = false;
  let any = false;
  for (let i = 0; i < forms.length; i++) {
    const f = forms[i];
    if (f?.length === 12 && ok(f)) any = true;
    if (f?.length === 12 && placeholderNumber(f)) grouped = true;
    if (i + 2 < forms.length && f?.length === 4 && forms[i + 1]?.length === 4 && forms[i + 2]?.length === 4 && ok(f + forms[i + 1] + forms[i + 2])) grouped = any = true;
    if (i + 1 < forms.length && f?.length === 4 && forms[i + 1]?.length === 8 && ok(f + forms[i + 1])) grouped = any = true;
  }
  return { grouped, any };
}

/** A line that carries a "Father's Name" label (or a word within an edit of Father / Fathers). */
const fatherLabel = (text: string): boolean => /father|पिता/i.test(text) || text.split(/\s+/).some((t) => t.length >= 6 && ocrDistance(squashLoose(t), 'fathers') <= 1);

/** DOB as OCR may read it (DOR, DOS, D0B ...): a label only on a page already known to be an ID card (DOS is "date of service" on a claim sheet). */
const dobWordish = (text: string): boolean => text.split(/\s+/).some((t) => t.length <= 5 && /^d[.]?[o0][.]?[bsr8][.]?$/i.test(t.replace(/[:;,]+$/, '')));
/** DOB or DOR (a B read as R): a label next to a valid card number. Never DOS: that is "date of service". */
const dobNearly = (text: string): boolean => text.split(/\s+/).some((t) => t.length <= 6 && /^d[.]?[o0][.]?[br8][.]?$/i.test(t.replace(/[:;,]+$/, '')));
/** DOB, D.O.B, D0B, DO8: the spellings that cannot be another field. */
const dobStrict = (text: string): boolean => text.split(/\s+/).some((t) => t.length <= 6 && /^d[.]?[o0][.]?[b8][.]?$/i.test(t.replace(/[:;,]+$/, '')));

/** A short garbled word right before a date ("TOR 07/11/1965"): a birth label OCR could not read. Never "DOS". Only used next to a valid card number. */
const GARBLED_LABEL_BEFORE_DATE = /(?:^|\s)([\p{L}\d]{3})[:;.]?\s+\d{1,2}[/.\-]?\d{2}[/.\-]\d{4}/u;
const labelBeforeDate = (lines: string[]): boolean =>
  lines.some((l) => {
    const m = GARBLED_LABEL_BEFORE_DATE.exec(l);
    if (!m) return false;
    const word = squashLoose(m[1]);
    return !/^do?s$/i.test(m[1]) && ocrDistance(word, 'dob') <= 1.5;
  });

export function pageFacts(page: PageText, evidence: DocEvidence = {}): PageFacts {
  const lines = page.views.map((v) => v.text);
  const text = lines.join('\n');
  return {
    text,
    lines,
    has: (...keywords) => keywords.some((k) => lines.some((l) => fuzzyIncludes(l, k))),
    hasRegex: (re) => re.test(text),
    mrz: evidence.mrz === true || /(?:^|\s)P\s*<\s*[A-Z<]{3}/.test(text) || lines.some((l) => l.length >= 40 && matchTd3Line2(l.replace(/\s+/g, '').toUpperCase()) !== null),
    number444: page.lines.some(hasNumber444),
    aadhaarNumber: page.lines.some((l) => aadhaarNumbersOn(l).grouped),
    aadhaarNumberAny: page.lines.some((l) => aadhaarNumbersOn(l).any),
    date: DATE_LIKE.test(text),
    gender: GENDER_WORD.test(text),
    relationPin: RELATION_PREFIX.test(text) && PIN6.test(text),
    pin: PIN6.test(text),
    panToken: PAN_TOKEN.test(text),
    dobLabel: DOB_ANCHOR.test(text) || dobStrict(text) || fuzzyIncludes(text, 'date of birth'),
    dobLabelLoose: dobNearly(text) || labelBeforeDate(lines),
    lineCount: lines.length,
  };
}

const AADHAAR_WORDS = (f: PageFacts) => f.hasRegex(/aadhaar|aadhar|आधार|unique\s+identification|uidai|enrol+ment|(?<![\p{L}\d])vid\s*[:\-]?\s*\d|(?<![\p{L}\d])v[il1|][do0]\s*[:;\-]?\s*\d{4}\s?\d{4}\s?\d{4}/iu) || f.has('aadhaar', 'unique identification authority', 'enrolment');
/** "Government of India" in full (Aadhaar, passport) and the "Govt. of India" abbreviation PAN cards print. */
const GOV_FULL = (f: PageFacts) => f.hasRegex(/government\s+of\s+india|भारत\s*सरकार/i) || f.has('government of india');
const GOV_INDIA = (f: PageFacts) => GOV_FULL(f) || f.hasRegex(/govt\.?\s+of\s+india/i);
const TAX_HEADER = (f: PageFacts) => f.hasRegex(/tax\s*dep|income\s*tax|आयकर/i) || f.has('income tax department');
const PERMANENT = (f: PageFacts) => f.hasRegex(/permanent\s*account/i) || f.has('permanent account number');
const BIRTH_ANCHOR = (f: PageFacts) => f.hasRegex(DOB_ANCHOR) || f.dobLabel;
/**
 * A PAN card, not a payslip that mentions the tax and prints a PAN: the card's own header (the department AND
 * "Govt. of India", which no payslip prints together), or the "Permanent Account Number" label / e-PAN wording on a
 * short, card-like page. A PAN-shaped token and the words "Income Tax" alone are not evidence.
 */
const TAX_DEPARTMENT = (f: PageFacts) => f.hasRegex(/income\s*tax\s*dep|tax\s*department|आयकर\s*विभाग/i) || f.has('income tax department');
const E_PAN = (f: PageFacts) => f.hasRegex(/\be-?\s?pan\b|electronic\s+permanent/i);
const CARD_LIKE_LINES = 28;
const SMALL_CARD_LINES = 16;
const PAN_CARD = (f: PageFacts) =>
  (TAX_DEPARTMENT(f) && GOV_INDIA(f)) ||
  (E_PAN(f) && f.panToken) ||
  ((PERMANENT(f) || f.hasRegex(/\bpan\s+card\b/i)) && (f.panToken || TAX_HEADER(f)) && f.lineCount <= CARD_LIKE_LINES) ||
  // a card photographed too small to read its header: a PAN-shaped token and the tax words on a page of a few lines
  (f.panToken && TAX_HEADER(f) && f.lineCount <= SMALL_CARD_LINES);

export const templates: Template[] = [
  {
    id: 'aadhaar-front',
    // Always an Aadhaar word (or the full "Government of India" without the tax header) with a birth label, or an
    // Aadhaar word with a 12-digit number, a date and a gender or birth label, or - with no word at all - a number whose
    // Verhoeff check digit is right together with a date, a gender word and a birth label. A bare 12-digit reference
    // number, a date and "Gender: Male" is a survey or an order page, not an ID.
    detect: (f) =>
      ((AADHAAR_WORDS(f) || (GOV_FULL(f) && !TAX_HEADER(f))) && (BIRTH_ANCHOR(f) || f.dobLabelLoose)) ||
      (AADHAAR_WORDS(f) && f.number444 && f.date && (f.gender || f.dobLabel || f.dobLabelLoose)) ||
      (f.aadhaarNumberAny && f.date && f.gender && (f.dobLabel || f.dobLabelLoose)),
    boilerplate: GOV,
    rules: [
      { kind: 'above', anchor: (t) => DOB_ANCHOR.test(t) || dobWordish(t), category: 'name', maxLines: 2 },
      { kind: 'dateAnywhere', category: 'dob' },
      // "VID : 9137 3564 3797 0585" under the number: the line is masked from the label on, whatever OCR made of the digits.
      { kind: 'label', label: /(?<![\p{L}\d])v[il1|][do](?![\p{L}\d])/iu, category: 'aadhaar', as: 'value', maxWords: 8 },
      // The gender is printed without a label ("MALE", "पुरुष / MALE"); only used when Sex is switched on.
      { kind: 'label', label: GENDER_WORD, category: 'sex', as: 'value', maxWords: 3, includeMatch: true },
    ],
  },
  {
    id: 'aadhaar-back',
    // A 12-digit tracking number on a delivery label with "C/O" and a PIN is not the back of an Aadhaar: an Aadhaar word or a number with a valid check digit is needed.
    detect: (f) =>
      (AADHAAR_WORDS(f) && (f.hasRegex(/\baddress\b|पता/i) || f.relationPin || f.hasRegex(RELATION_PREFIX))) ||
      (GOV_FULL(f) && f.relationPin && f.number444) ||
      (f.relationPin && f.aadhaarNumber) ||
      (f.aadhaarNumber && f.pin && f.has('address')),
    boilerplate: GOV,
    rules: [{ kind: 'addressFrom', start: RELATION_PREFIX }],
  },
  {
    id: 'pan',
    detect: (f) => PAN_CARD(f),
    boilerplate: GOV,
    rules: [
      // Old layout: no labels, name then father's name directly under the header.
      { kind: 'afterHeader', header: /income\s+tax\s+department|tax\s*dep|आयकर\s*विभाग|govt\.?\s+of\s+india|government\s+of\s+india/i, category: 'name', count: 2, unlessLabelled: true },
      // New (e-PAN) layout: the holder's name is the line above the "Father's Name" label.
      { kind: 'above', anchor: fatherLabel, category: 'name', maxLines: 1 },
      // Bilingual layout of the 2000s: "नाम /NAME" (OCR: "INAME", "|NAME") over the name, which may take two lines.
      { kind: 'below', anchor: /^(?!.*(?:father|पिता)).*(?:^|[\s\/|(\[])[\/|Il1]?name\b/i, category: 'name', count: 2, until: /father|पिता|date\s+of\s+birth|signature/i },
      // Either layout: the only date on the card is the date of birth.
      { kind: 'dateLine', category: 'dob' },
    ],
  },
  {
    id: 'passport',
    detect: (f) =>
      f.mrz ||
      ((f.hasRegex(/passport|republic\s+of\s+india/i) || f.has('passport', 'republic of india')) && (f.hasRegex(/sur\s*name|given\s+name|place\s+of\s+birth|date\s+of\s+expiry|nationality/i) || f.has('surname', 'given names', 'place of birth', 'date of expiry', 'nationality'))) ||
      // the back (address) page of an Indian passport: the parents' and spouse's names, the address, the old passport and file number
      (PASSPORT_BACK.test(f.text) && f.hasRegex(/passport|file\s*n[o0]/i)),
    boilerplate: GOV,
    rules: [
      // Back page: under "Name of Father/Legal Guardian" come the father's, mother's and spouse's names (their own small labels are often not read)...
      { kind: 'below', anchor: PASSPORT_BACK, category: 'name', count: 3 },
      // ...then the address, up to the old passport number's own label (older passports print the PIN without "PIN:")...
      { kind: 'below', anchor: PASSPORT_BACK, category: 'address', count: 7, skip: 3, until: /passport\s*n[o0]|file\s*n[o0]/i },
      // ...and the old passport number with its date and place of issue, then the file number.
      { kind: 'below', anchor: /passport\s*n[o0].{0,12}(?:date|issue)|old\s+passport/i, category: 'passport', count: 2 },
      { kind: 'label', label: /(?:^|\s)sur\s*name/i, category: 'name', as: 'name' },
      { kind: 'label', label: /given\s+names?\s*(?:\(s\))?/i, category: 'name', as: 'name' },
      // the file number (the passport office's code, then letters and digits: MAS0012345678), read however faintly
      { kind: 'token', pattern: /^[A-Z]{3}[A-Z0-9]{8,12}$/, minDigits: 6, category: 'passport' },
      // the given name left unread on a faint scan: the band under its label
      { kind: 'fieldBelow', label: /given\s*names?/i, category: 'name' },
      { kind: 'label', label: /name\s+of\s+(?:father|mother|spouse|legal\s+guardian)/i, category: 'name', as: 'name' },
      { kind: 'label', label: /old\s+passport\s+(?:no|number)/i, category: 'passport', as: 'value', maxWords: 2 },
      // The address on the back page: the lines above a "PIN:362265" line.
      { kind: 'addressUpTo', pin: /\bpin\s*[:\-]?\s*\d{6}\b/i, maxLines: 4 },
    ],
  },
  {
    id: 'voter',
    detect: (f) => f.hasRegex(/election\s+commission|elector\s+photo|\bepic\b|निर्वाचन/i),
    boilerplate: GOV,
    rules: [
      { kind: 'label', label: /elector['’`]?s?\s*name/i, category: 'name', as: 'name' },
      { kind: 'label', label: /relation['’`]?s?\s*name|father['’`]?s?\s*name|husband['’`]?s?\s*name/i, category: 'name', as: 'name' },
      // "Father / Mother / Husband's Name" printed over two lines: the name sits on the first, after "Father / Mother"
      { kind: 'label', label: /father\s*\S{0,2}\s*mother/i, category: 'name', as: 'name' },
    ],
  },
  {
    // A US Social Security card: the number, then "This number has been established for", then the name.
    id: 'ssn-card',
    detect: (f) => f.hasRegex(/s[o0]cial\s*secur/i) && (f.hasRegex(/established\s+for|account\s+number|social\s+security\s+card|ssa\.gov/i) || f.has('social security card', 'this number has been established for')),
    boilerplate: /social\s*secur|established\s+for|signature|not\s+valid|valid\s+for\s+work|employment|dhs\s+authorization|united\s+states|administration/i,
    rules: [{ kind: 'numberToken', category: 'ssn', minDigits: 7, nameBelow: true }],
  },
];

/** Which templates match this page (usually zero or one; a card photographed front and back matches two). */
export function detectDocTypes(page: PageText, evidence: DocEvidence = {}): DocType[] {
  return docTypesOf(pageFacts(page, evidence));
}

const docTypesOf = (facts: PageFacts): DocType[] => templates.filter((t) => t.detect(facts)).map((t) => t.id);

/**
 * The kinds of document a page is, judged on several readings of it together: what one reading saw (the
 * address label) and what another saw (the PIN and the number) count as seen on the same page.
 */
export function detectDocTypesAcross(pages: PageText[], evidence: DocEvidence = {}): DocType[] {
  const all = pages.map((p) => pageFacts(p, evidence));
  const some = (pick: (f: PageFacts) => boolean) => all.some(pick);
  const merged: PageFacts = {
    text: all.map((f) => f.text).join('\n'),
    lines: all.flatMap((f) => f.lines),
    has: (...k) => all.some((f) => f.has(...k)),
    hasRegex: (re) => all.some((f) => f.hasRegex(re)),
    mrz: some((f) => f.mrz),
    number444: some((f) => f.number444),
    aadhaarNumber: some((f) => f.aadhaarNumber),
    aadhaarNumberAny: some((f) => f.aadhaarNumberAny),
    date: some((f) => f.date),
    gender: some((f) => f.gender),
    relationPin: some((f) => f.relationPin),
    pin: some((f) => f.pin),
    panToken: some((f) => f.panToken),
    dobLabel: some((f) => f.dobLabel),
    dobLabelLoose: some((f) => f.dobLabelLoose),
    lineCount: Math.max(0, ...all.map((f) => f.lineCount)),
  };
  return docTypesOf(merged);
}

const letters = (t: string) => (t.match(/\p{L}/gu) ?? []).length;

/** Words OCR is sure enough about to judge a line by (a stray "1:" read from a border must not reject a name). */
const usable = (w: Word) => (w.conf ?? 100) >= 40;

function eligibleNameLine(idx: LabelIndex, li: number, t: Template): boolean {
  const solid = idx.lines[li].words.filter(usable);
  const text = solid.map((w) => w.text).join(' ');
  if (/\d/.test(text) || letters(text) < 3) return false;
  if (t.boilerplate.test(text) || FIELD_LABELS.test(text)) return false;
  // On a PAN card (whose title and header sit right above the name) a name is read with some confidence and is made of letters:
  // a reading that could not make out a line (the title, a hologram, a label) gives short, low-confidence fragments with stray
  // marks, and must not take them for the name. On an Aadhaar front the line above the English name is the regional-script
  // one, which OCR can only read as fragments like these, and is exactly what must be masked.
  if (t.id === 'pan') {
    const confs = solid.map((w) => w.conf ?? 100).sort((a, b) => a - b);
    if (confs[Math.floor(confs.length / 2)] < 55) return false;
    const compact = text.replace(/\s+/g, '');
    if (letters(compact) < compact.length * 0.85 || !solid.some((w) => letters(w.text) >= 3)) return false;
  }
  // the title of a PAN card ("e-Permanent Account Number Card", as OCR garbles it) sits right above the name
  if (t.id === 'pan' && (fuzzyIncludes(text, 'permanent account number') || fuzzyIncludes(text, 'account number card'))) return false;
  return !idx.labels[li].some((o: LabelOcc) => o.def.kind !== 'hint' && o.firstWord === 0 && o.lastWord === idx.lines[li].words.length - 1);
}

/** A leading "Name:" label (as OCR may have read it: Mame, Nane) is not part of the name. */
function withoutLabel(ws: Word[]): Word[] {
  let i = 0;
  while (i < ws.length - 1) {
    const letters = ws[i].text.replace(/[^\p{L}]/gu, '').toLowerCase();
    const bare = !letters && /^[:;.\-\/|]+$/.test(ws[i].text);
    const label = letters.length >= 3 && letters.length <= 5 && ocrDistance(letters, 'name') <= 1 && (/[:;]$/.test(ws[i].text) || ws.length > i + 2 || /^[:;]/.test(ws[i + 1].text));
    if (!label && !bare) break;
    i++;
  }
  return ws.slice(i);
}

/** Word ids of lines, without the junk OCR read from a hologram or border (see tightWords) and without a leading label. */
const wordIds = (ws: Word[]) => tightWords(withoutLabel(ws)).map((w) => w.id);

export function templateFindings(idx: LabelIndex, existing: Finding[], enabled: (c: string) => boolean, docTypes: DocType[]): { docTypes: DocType[]; findings: Finding[] } {
  const findings: Finding[] = [];
  for (const id of docTypes) {
    const t = templates.find((x) => x.id === id)!;
    for (const rule of t.rules) {
      if ('category' in rule && !enabled(rule.category)) continue;
      switch (rule.kind) {
        case 'above': {
          const anchor = idx.views.findIndex((v) => matches(rule.anchor, v.text));
          if (anchor <= 0) break;
          const taken: Word[] = [];
          let prev = idx.lines[anchor];
          for (let k = anchor - 1; k >= 0 && anchor - k <= rule.maxLines; k--) {
            const l = idx.lines[k];
            if (prev.bbox.y - (l.bbox.y + l.bbox.h) > Math.max(prev.height, l.height) * 2.5) break;
            if (!eligibleNameLine(idx, k, t)) break;
            taken.push(...l.words);
            prev = l;
          }
          const ids = wordIds(taken);
          if (ids.length) findings.push({ category: rule.category, wordIds: ids, source: 'template', confidence: 0.8 });
          break;
        }
        case 'afterHeader': {
          if (rule.unlessLabelled && [...existing, ...findings].some((f) => f.category === rule.category)) break;
          const header = idx.views.findIndex((v) => rule.header.test(v.text));
          if (header < 0) break;
          const taken: Word[][] = [];
          let prev = idx.lines[header];
          for (let k = header + 1; k < idx.lines.length && k <= header + 8 && taken.length < rule.count; k++) {
            const l = idx.lines[k];
            if (l.bbox.y - (prev.bbox.y + prev.bbox.h) > prev.height * 2.5) break;
            if (!eligibleNameLine(idx, k, t)) {
              if (taken.length) break; // the run of name lines is over
              continue; // still in the header block
            }
            taken.push(l.words);
            prev = l;
          }
          for (const ws of taken) {
            const ids = wordIds(ws);
            if (ids.length) findings.push({ category: rule.category, wordIds: ids, source: 'template', confidence: 0.75 });
          }
          break;
        }
        case 'label':
          findings.push(...valueAfter(idx, rule.label, { category: rule.category, kind: rule.as, maxWords: rule.maxWords, includeMatch: rule.includeMatch }));
          break;
        case 'addressFrom':
          if (enabled('address')) findings.push(...valueAfter(idx, rule.start, { category: 'address', kind: 'address', includeMatch: true }));
          break;
        case 'addressUpTo': {
          const pinLine = idx.views.findIndex((v) => rule.pin.test(v.text));
          if (pinLine < 0) break;
          const taken: Word[] = [...idx.lines[pinLine].words];
          let prev = idx.lines[pinLine];
          let count = 1;
          for (let k = pinLine - 1; k >= 0 && count < rule.maxLines; k--) {
            const l = idx.lines[k];
            if (prev.bbox.y - (l.bbox.y + l.bbox.h) > Math.max(prev.height, l.height) * 2.6) break;
            const solid = l.words.filter(usable);
            const text = solid.map((w) => w.text).join(' ');
            // A line of the address: letters (and a house number), no field label, mostly capitals.
            if (letters(text) < 4 || FIELD_LABELS.test(text) || t.boilerplate.test(text) || idx.labels[k].some((o) => o.def.kind !== 'hint' && o.def.kind !== 'address')) break;
            if (solid.length < 2 && (solid[0]?.text.length ?? 0) < 5) break;
            taken.push(...solid);
            prev = l;
            count++;
          }
          const ids = wordIds(taken);
          if (ids.length) findings.push({ category: 'address', wordIds: ids, source: 'template', confidence: 0.75 });
          break;
        }
        case 'below': {
          // Lines with nothing readable on them (specks, a hologram read as junk) are passed over and not counted.
          const anchor = idx.views.findIndex((v) => rule.anchor.test(v.text));
          if (anchor < 0) break;
          let prev = idx.lines[anchor];
          let seen = 0;
          for (let k = anchor + 1; k < idx.lines.length && seen < (rule.skip ?? 0) + rule.count; k++) {
            const l = idx.lines[k];
            const solid = l.words.filter(usable);
            if (!solid.some((w) => letters(w.text) + (w.text.match(/\d/g) ?? []).length >= 3)) continue;
            if (l.bbox.y - (prev.bbox.y + prev.bbox.h) > Math.max(prev.height, l.height) * 3) break;
            if (rule.until?.test(idx.views[k].text)) break;
            prev = l;
            if (seen++ < (rule.skip ?? 0)) continue;
            const ids = wordIds(solid);
            if (ids.length) findings.push({ category: rule.category, wordIds: ids, source: 'template', confidence: 0.7 });
          }
          break;
        }
        case 'fieldBelow': {
          const li = idx.views.findIndex((v) => rule.label.test(v.text));
          if (li < 0 || li + 1 >= idx.lines.length) break;
          const line = idx.lines[li];
          // the label's first word: the field starts under it (junk read left of a label, a photo's edge, is not the field)
          const first = line.words.find((w) => /given|name/i.test(w.text)) ?? line.words[0];
          const nextAt = idx.lines.findIndex((l, k) => k > li && l.bbox.y >= line.bbox.y + line.bbox.h && l.words.some((w) => usable(w) && letters(w.text) >= 3));
          const next = nextAt >= 0 ? idx.lines[nextAt] : undefined;
          if (!next) break;
          const top = line.bbox.y + line.bbox.h;
          // the value's letters are taller than the labels and may reach into the next label row's box
          const h = Math.min(next.bbox.y - top + next.height * 0.5, line.height * 6);
          if (h < line.height * 0.8) break;
          // values in a column share their left edge: line it up with the value found just above the label (the
          // surname), since the label itself may start with words OCR could not read (a regional-script caption)
          const byWord = new Map(idx.lines.flatMap((l) => l.words).map((w) => [w.id, w]));
          const above = [...existing, ...findings]
            .flatMap((f) => (f.wordIds ?? []).map((id) => byWord.get(id)))
            .filter((w): w is Word => !!w && w.bbox.y + w.bbox.h <= line.bbox.y + 1 && line.bbox.y - (w.bbox.y + w.bbox.h) <= line.height * 4);
          const left = above.length ? Math.min(first.bbox.x, ...above.map((w) => w.bbox.x)) : first.bbox.x;
          const right = Math.max(line.bbox.x + line.bbox.w, next.bbox.x + next.bbox.w);
          const box = { x: left, y: top, w: Math.min(right - left, line.height * 30), h };
          const inBox = (b: BBox) => b.x + b.w / 2 >= box.x && b.x + b.w / 2 <= box.x + box.w && b.y + b.h / 2 >= box.y && b.y + b.h / 2 <= box.y + box.h;
          const byId = new Map(idx.lines.flatMap((l) => l.words).map((w) => [w.id, w]));
          // a finding on the next row does not cover the field when that row is the next labels ("Nationality", "Date of
          // Birth") misread as a value; when it is the value itself, the field is covered
          const labelRow = idx.labels[nextAt].some((o) => o.def.kind !== 'hint');
          const nextIds = new Set(labelRow ? next.words.map((w) => w.id) : []);
          const covered = [...existing, ...findings].some((f) => f.category === rule.category && (f.wordIds ?? []).some((id) => { const w = byId.get(id); return !!w && !nextIds.has(id) && inBox(w.bbox); }));
          if (!covered && box.w > line.height * 3) findings.push({ category: rule.category, bbox: box, source: 'template', confidence: 0.55 });
          break;
        }
        case 'token': {
          for (const l of idx.lines) {
            const hits = l.words.filter((w) => {
              const t = w.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
              return /^[A-Z0-9.,:;\-]+$/i.test(w.text.trim()) && rule.pattern.test(t) && (t.match(/\d/g) ?? []).length >= rule.minDigits;
            });
            if (hits.length) findings.push({ category: rule.category, wordIds: hits.map((w) => w.id), source: 'template', confidence: 0.6 });
          }
          break;
        }
        case 'numberToken': {
          idx.lines.forEach((l, li) => {
            const tokens = l.words.filter((w) => (w.text.replace(/[-–\s]/g, '').match(/\d/g) ?? []).length >= rule.minDigits && /^[^\p{L}]*\d[\d\-–]*[^\p{L}]*$/u.test(w.text));
            if (!tokens.length || /\d{3}[-.\s]\d{3}[-.\s]\d{4}/.test(idx.views[li].text) || DATE_SEPARATED.test(idx.views[li].text)) return;
            findings.push({ category: rule.category, wordIds: tokens.map((w) => w.id), source: 'template', confidence: 0.6 });
            if (!rule.nameBelow || !enabled('name')) return;
            for (let k = li + 1; k < idx.lines.length && k <= li + 3; k++) {
              const n = idx.lines[k];
              if (n.bbox.y - (l.bbox.y + l.bbox.h) > Math.max(l.height, n.height) * 4) break;
              const solid = n.words.filter((w) => usable(w) && (w.conf ?? 100) >= 60 && /^[A-Z][A-Z.'\-]*$/.test(w.text));
              if (solid.filter((w) => w.text.length >= 2).length >= 2 && !t.boilerplate.test(idx.views[k].text)) {
                findings.push({ category: 'name', wordIds: solid.map((w) => w.id), source: 'template', confidence: 0.6 });
                break;
              }
            }
          });
          break;
        }
        case 'dateLine':
          idx.lines.forEach((l, li) => {
            const solid = l.words.filter(usable);
            if (solid.length && DATE_ONLY.test(solid.map((w) => w.text).join(' '))) findings.push({ category: rule.category, wordIds: wordIds(solid), source: 'template', confidence: 0.8 });
            void li;
          });
          break;
        case 'dateAnywhere':
          idx.lines.forEach((l, li) => {
            const view = idx.views[li];
            if (/issue|download|valid|expir|print/i.test(view.text)) return;
            const m = new RegExp(DATE_SEPARATED.source, 'g');
            for (const hit of view.text.matchAll(m)) {
              const ids = wordsInRange(view, hit.index!, hit.index! + hit[0].length).map((i) => l.words[i]);
              if (ids.length) findings.push({ category: rule.category, wordIds: wordIds(ids), source: 'template', confidence: 0.7 });
            }
          });
          break;
      }
    }
  }
  return { docTypes, findings };
}
