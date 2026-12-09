// Card templates: recognise the kind of document by its keywords, then apply layout rules that labels
// alone cannot express (a name printed above the date of birth, the first lines below a header).
// Everything here is data plus three small interpreters, so adding a card means adding an entry.
import type { Finding, Word } from '../types';
import { valueAfter, type LabelIndex } from '../labels/engine';
import type { CategoryId } from '../types';
import { genderWordsPattern, regionalLabels } from '../labels/regional';
import { normaliseText } from '../normalise';

/** Date-of-birth wordings in every supported language, as one alternation (spaces match any whitespace). */
const REGIONAL_DOB = regionalLabels.flatMap((r) => r.fields.dob).map((w) => normaliseText(w).replace(/\s+/g, '\\s*')).join('|');
const DOB_ANCHOR = new RegExp(`\\bdob\\b|d\\.o\\.b|year\\s+of\\s+birth|date\\s+of\\s+birth|जन्म|${REGIONAL_DOB}`, 'iu');
/** male / female / transgender in English and every supported language. */
const GENDER_WORD = new RegExp(`(?<![\\p{L}\\p{M}])(?:male|female|transgender|${genderWordsPattern()})(?![\\p{L}\\p{M}])`, 'iu');

export type DocType = 'aadhaar-front' | 'aadhaar-back' | 'pan' | 'passport' | 'voter';

type TemplateRule =
  /** The line(s) directly above the line matching `anchor`. */
  | { kind: 'above'; anchor: RegExp; category: CategoryId; maxLines: number }
  /** The first `count` text lines below the header, unless a labelled name was already found. */
  | { kind: 'afterHeader'; header: RegExp; category: CategoryId; count: number; unlessLabelled: boolean }
  /** The value of a label that the general dictionary does not know. */
  | { kind: 'label'; label: RegExp; category: CategoryId; as: 'name' | 'value'; maxWords?: number; includeMatch?: boolean }
  /** An address block that starts at a line matching `start` (inclusive) and runs to the PIN/ZIP line. */
  | { kind: 'addressFrom'; start: RegExp };

export interface Template {
  id: DocType;
  /** Every group must match at least one pattern somewhere on the page (case-insensitive). */
  detect: RegExp[][];
  /** Header and boilerplate lines that are never a name. */
  boilerplate: RegExp;
  rules: TemplateRule[];
}

const GOV = /government\s+of\s+india|govt\.?\s+of\s+india|भारत\s*सरकार|unique\s+identification|authority\s+of\s+india|aadhaar|aadhar|आधार|uidai|income\s+tax|permanent\s+account|आयकर|election\s+commission|passport|republic\s+of\s+india/i;
const FIELD_LABELS = /date\s+of\s+birth|\bdob\b|year\s+of\s+birth|signature|father|mother|\bname\b|address|sex|gender|male|female|जन्म|पता|card|number|help@|www\.|\.gov|\.in\b/i;

export const templates: Template[] = [
  {
    id: 'aadhaar-front',
    detect: [[/aadhaar|aadhar|आधार|unique\s+identification|uidai|government\s+of\s+india|भारत\s*सरकार/i], [DOB_ANCHOR]],
    boilerplate: GOV,
    rules: [
      { kind: 'above', anchor: DOB_ANCHOR, category: 'name', maxLines: 2 },
      // The gender is printed without a label ("MALE", "पुरुष / MALE"); only used when Sex is switched on.
      { kind: 'label', label: GENDER_WORD, category: 'sex', as: 'value', maxWords: 3, includeMatch: true },
    ],
  },
  {
    id: 'aadhaar-back',
    detect: [[/aadhaar|aadhar|आधार|unique\s+identification|uidai/i], [/\baddress\b|पता|(?:^|\s)[sdwc]\s*\/\s*o(?![\p{L}])/iu]],
    boilerplate: GOV,
    rules: [{ kind: 'addressFrom', start: /(?:^|\s)(?:c\s*\/\s*o|s\s*\/\s*o|d\s*\/\s*o|w\s*\/\s*o)(?![\p{L}])/iu }],
  },
  {
    id: 'pan',
    detect: [[/income\s+tax\s+department|आयकर\s*विभाग/i], [/permanent\s+account|\bpan\b|govt\.?\s+of\s+india|government\s+of\s+india/i]],
    boilerplate: GOV,
    // Old layout: no labels, name then father's name directly under the header.
    rules: [{ kind: 'afterHeader', header: /income\s+tax\s+department|आयकर\s*विभाग|govt\.?\s+of\s+india|government\s+of\s+india/i, category: 'name', count: 2, unlessLabelled: true }],
  },
  {
    id: 'passport',
    detect: [[/passport|republic\s+of\s+india|p\s*<\s*ind/i], [/sur\s*name|given\s+name|place\s+of\s+birth|date\s+of\s+expiry|nationality/i]],
    boilerplate: GOV,
    rules: [
      { kind: 'label', label: /(?:^|\s)sur\s*name/i, category: 'name', as: 'name' },
      { kind: 'label', label: /given\s+names?\s*(?:\(s\))?/i, category: 'name', as: 'name' },
      { kind: 'label', label: /name\s+of\s+(?:father|mother|spouse|legal\s+guardian)/i, category: 'name', as: 'name' },
      { kind: 'label', label: /old\s+passport\s+(?:no|number)/i, category: 'passport', as: 'value', maxWords: 2 },
    ],
  },
  {
    id: 'voter',
    detect: [[/election\s+commission|elector\s+photo|\bepic\b|निर्वाचन/i]],
    boilerplate: GOV,
    rules: [
      { kind: 'label', label: /elector['’`]?s?\s*name/i, category: 'name', as: 'name' },
      { kind: 'label', label: /relation['’`]?s?\s*name|father['’`]?s?\s*name|husband['’`]?s?\s*name/i, category: 'name', as: 'name' },
    ],
  },
];

/** Which templates match this page (usually zero or one). */
export function detectDocTypes(idx: LabelIndex): DocType[] {
  const text = idx.views.map((v) => v.text).join('\n');
  return templates.filter((t) => t.detect.every((group) => group.some((re) => re.test(text)))).map((t) => t.id);
}

const letters = (t: string) => (t.match(/\p{L}/gu) ?? []).length;

function eligibleNameLine(idx: LabelIndex, li: number, t: Template): boolean {
  const text = idx.views[li].text;
  if (/\d/.test(text) || letters(text) < 3) return false;
  if (t.boilerplate.test(text) || FIELD_LABELS.test(text)) return false;
  return !idx.labels[li].some((o) => o.def.kind !== 'hint' && o.firstWord === 0 && o.lastWord === idx.lines[li].words.length - 1);
}

const wordIds = (ws: Word[]) => ws.map((w) => w.id);

export function templateFindings(idx: LabelIndex, existing: Finding[], enabled: (c: string) => boolean): { docTypes: DocType[]; findings: Finding[] } {
  const docTypes = detectDocTypes(idx);
  const findings: Finding[] = [];
  for (const id of docTypes) {
    const t = templates.find((x) => x.id === id)!;
    for (const rule of t.rules) {
      if ('category' in rule && !enabled(rule.category)) continue;
      switch (rule.kind) {
        case 'above': {
          const anchor = idx.views.findIndex((v) => rule.anchor.test(v.text));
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
          if (taken.length) findings.push({ category: rule.category, wordIds: wordIds(taken), source: 'template', confidence: 0.8 });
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
          for (const ws of taken) findings.push({ category: rule.category, wordIds: wordIds(ws), source: 'template', confidence: 0.75 });
          break;
        }
        case 'label':
          findings.push(...valueAfter(idx, rule.label, { category: rule.category, kind: rule.as, maxWords: rule.maxWords, includeMatch: rule.includeMatch }));
          break;
        case 'addressFrom':
          if (enabled('address')) findings.push(...valueAfter(idx, rule.start, { category: 'address', kind: 'address', includeMatch: true }));
          break;
      }
    }
  }
  return { docTypes, findings };
}
