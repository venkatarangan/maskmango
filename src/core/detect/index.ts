// L0 detection: rules + validators, label proximity, card templates, merged into Finding[].
import { config, type CategoryId } from '../../config';
import type { Finding, Word } from './types';
import { buildLines, digitRunViews, lineView, wordsInRange, type TextView } from './text';
import { buildLabelIndex, labelFindings } from './labels/engine';
import { analyseMrz, rules, type RuleContext } from './rules';
import type { MrzData } from './rules/mrz';
import { mrzEcho } from './rules/mrzEcho';
import { detectDocTypes, templateFindings, type DocType } from './templates';
import { mergeFindings } from './merge';
import { normaliseText } from './normalise';

export type { Finding, Word, BBox } from './types';
export { findingBoxes } from './boxes';
export { mergeFindings } from './merge';

export interface DetectOptions {
  /** Categories to look for; defaults to the config defaults. */
  enabled?: Partial<Record<CategoryId, boolean>>;
  /** ISO region for phone numbers, e.g. "IN". */
  region?: string;
  /** Document kinds known from elsewhere (another reading of the same page): added to the ones recognised here. */
  docTypes?: readonly DocType[];
  /** What the MRZ of another reading of the same page says: its values are looked for in this one too. */
  mrz?: readonly MrzData[];
}

export interface DetectResult {
  findings: Finding[];
  docTypes: DocType[];
  /** What the page's MRZ lines say (for the other readings of the same page). */
  mrz: MrzData[];
}

/** Region from the browser locale ("en-IN" -> "IN"), or the config default. */
export function localeRegion(language?: string): string {
  const lang = language ?? (typeof navigator !== 'undefined' ? navigator.language : '');
  const m = /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(lang ?? '');
  return m ? m[1].toUpperCase() : config.defaultRegion;
}

const defaultEnabled = (): Record<string, boolean> => Object.fromEntries(config.categories.map((c) => [c.id, c.defaultOn]));

/** The words as the rules read them: NFC, no joiners, ASCII digits (Indic and Arabic-Indic digits become 0-9). Boxes and ids stay. */
export function normaliseWords(words: Word[]): Word[] {
  return words.map((w) => {
    const text = normaliseText(w.text);
    return text === w.text ? w : { ...w, text };
  });
}

/** Dates as written on forms: 15/03/2018, 15-03-18, 15 03 2018, 15 Mar 2018, 15032018. */
const DATE_FORMS = [
  /(?<!\d)\d{1,2}\s*[/.\-]\s*\d{1,2}\s*[/.\-]\s*(?:19|20)?\d{2}(?!\d)/g,
  /(?<!\d)(?:0[1-9]|[12]\d|3[01])\s(?:0[1-9]|1[0-2])\s(?:19|20)\d{2}(?!\d)/g,
  /(?<!\d)\d{1,2}[ -](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[ -,]*(?:19|20)?\d{2}(?!\d)/gi,
  /(?<!\d)(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:19|20)\d{2}(?!\d)/g,
];
/** Is this text only dates (and the little between them)? A phone number is not: libphonenumber reads "15/03/2018 14/03/2028" as one. */
export function onlyDates(text: string): boolean {
  let rest = text;
  for (const re of DATE_FORMS) rest = rest.replace(re, ' ');
  return rest !== text && (rest.match(/\d/g) ?? []).length < 6;
}

/**
 * A helpline or e-mail address an issuing authority prints on every card it issues (config.detect.publicContacts), or a
 * toll-free number:
 * compared as digits only (phones) or lower-cased without spaces (e-mail), so "1800 300 1947", "1947 1947" and
 * "help @uidai.gov.in" all count.
 */
export function isPublicContact(text: string): boolean {
  const p = config.detect.publicContacts;
  const digits = text.replace(/\D/g, '');
  if (digits && (p.phones as readonly string[]).some((n) => digits === n || digits === n + n)) return true;
  // an Indian toll-free number (1800 ...) is always a business line
  if (/^1800\d{6,7}$/.test(digits)) return true;
  const mail = text.toLowerCase().replace(/\s+/g, '');
  return mail.includes('@') && (p.emails as readonly string[]).includes(mail.replace(/^[^\w]+|[^\w]+$/g, ''));
}

export function detect(rawWords: Word[], options: DetectOptions = {}): DetectResult {
  const words = normaliseWords(rawWords);
  const on = { ...defaultEnabled(), ...options.enabled } as Record<string, boolean>;
  const enabled = (c: string) => on[c] === true;
  const region = options.region ?? localeRegion();

  const lines = buildLines(words);
  // What kind of document is this? Decided first (from header words or from structure: an MRZ, a 4-4-4 number
  // with a date and a gender word ...) because it changes how strictly numbers are validated and whether
  // garbled labels are accepted.
  const mrz = analyseMrz(lines);
  const docTypes = [...new Set<DocType>([...detectDocTypes({ lines, views: lines.map((l) => lineView(l)) }, { mrz: mrz.data.length > 0 || (options.mrz?.length ?? 0) > 0 }), ...(options.docTypes ?? [])])];
  const docSet = new Set<DocType>(docTypes);
  const idx = buildLabelIndex(lines, { fuzzy: docTypes.length > 0 });
  const found: Finding[] = [];

  // Rules over the line text and over digit-joined runs.
  lines.forEach((line, li) => {
    const views: { kind: 'line' | 'digits'; view: TextView }[] = [{ kind: 'line', view: idx.views[li] ?? lineView(line) }];
    for (const run of digitRunViews(line)) views.push({ kind: 'digits', view: run });
    for (const { kind, view } of views) {
      const ctx: RuleContext = {
        region,
        docTypes: docSet,
        hint: (hintKind, start) => {
          const w = view.wordAt[Math.min(start, view.wordAt.length - 1)];
          return w >= 0 && idx.hint(hintKind, li, w);
        },
      };
      for (const rule of rules) {
        if (!rule.views.includes(kind)) continue;
        for (const hit of rule.find(view.text, kind, ctx)) {
          if (!enabled(hit.category)) continue;
          const ids = wordsInRange(view, hit.start, hit.end).map((i) => line.words[i].id);
          // a run of dates (issue and expiry dates side by side) is not a phone number, however many digits it has
          if (hit.category === 'phone' && onlyDates(wordsInRange(view, hit.start, hit.end).map((i) => line.words[i].text).join(' '))) continue;
          // the issuer's own helpline or e-mail printed on every card (UIDAI's 1947, help@uidai.gov.in) is nobody's personal detail
          if ((hit.category === 'phone' || hit.category === 'email') && isPublicContact(wordsInRange(view, hit.start, hit.end).map((i) => line.words[i].text).join(' '))) continue;
          // an identity card carries no vehicle number: a plate-shaped token on one is a fragment of something else
          if (hit.category === 'vehicle_plate' && docSet.size) continue;
          if (ids.length) found.push({ category: hit.category, wordIds: ids, source: 'rule', confidence: hit.confidence });
        }
      }
    }
  });
  if (enabled('passport')) found.push(...mrz.findings);
  // What the MRZ says (number, names, date of birth) is looked for elsewhere on the page too.
  found.push(...mrzEcho(lines, [...mrz.data, ...(options.mrz ?? []).map((d) => ({ ...d, lines: [] }))], enabled));

  found.push(...labelFindings(idx, enabled));
  const tpl = templateFindings(idx, found, enabled, docTypes);
  found.push(...tpl.findings);

  return { findings: mergeFindings(found.filter((f) => enabled(f.category))), docTypes: tpl.docTypes, mrz: mrz.data };
}

export function detectFindings(words: Word[], options: DetectOptions = {}): Finding[] {
  return detect(words, options).findings;
}
