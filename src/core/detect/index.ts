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
