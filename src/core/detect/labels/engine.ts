// Label proximity engine: finds labels in each line, then the value that belongs to each one.
// Value = the rest of the same line after the label (and after ":" or "-"); if that is empty, the
// next line below that sits under the label. Addresses continue over several lines.
import { config } from '../../../config';
import type { BBox, Finding, Word } from '../types';
import { lineView, unionBox, type Line, type TextView } from '../text';
import { allowedEdits, ocrDistance, squashLoose } from '../fuzzy';
import { labelDefs, type HintKind, type LabelDef } from './dictionary';

export interface LabelOcc {
  def: LabelDef;
  line: number; // index into lines[]
  start: number; // chars in the line view
  end: number;
  firstWord: number; // indices into line.words
  lastWord: number;
  bbox: BBox;
}

const BOUND_BEFORE = '(?<![\\p{L}\\p{M}\\p{N}])';
const BOUND_AFTER = '(?![\\p{L}\\p{M}\\p{N}])';

const compiled = labelDefs.map((def) => ({ def, regexes: def.patterns.map((p) => new RegExp(`${BOUND_BEFORE}(?:${p})${BOUND_AFTER}`, 'giu')) }));

function wordsCovering(view: TextView, start: number, end: number): [number, number] | null {
  let first = -1;
  let last = -1;
  for (let i = start; i < end; i++) {
    const w = view.wordAt[i];
    if (w < 0) continue;
    if (first < 0) first = w;
    last = w;
  }
  return first < 0 ? null : [first, last];
}

/** All labels in one line, longest match winning where they overlap ("Father's Name" over "Name"). */
export function findLabelsInLine(line: Line, view: TextView = lineView(line), fuzzy = false): LabelOcc[] {
  const raw: (LabelOcc & { order: number })[] = [];
  compiled.forEach(({ def, regexes }, order) => {
    for (const re of regexes) {
      re.lastIndex = 0;
      for (const m of view.text.matchAll(re)) {
        const start = m.index!;
        const end = start + m[0].length;
        const span = wordsCovering(view, start, end);
        if (!span) continue;
        if (!acceptable(def, view.text, start, end, span[0], line)) continue;
        raw.push({
          def,
          line: line.index,
          start,
          end,
          firstWord: span[0],
          lastWord: span[1],
          bbox: unionBox(line.words.slice(span[0], span[1] + 1).map((w) => w.bbox)),
          order,
        });
      }
    }
  });
  raw.sort((a, b) => b.end - b.start - (a.end - a.start) || a.order - b.order || a.start - b.start);
  const kept: LabelOcc[] = [];
  for (const occ of raw) {
    if (kept.some((k) => occ.start < k.end && k.start < occ.end)) continue;
    const { order: _o, ...rest } = occ;
    void _o;
    kept.push(rest);
  }
  if (fuzzy) kept.push(...fuzzyLabelsInLine(line, view, kept));
  return kept.sort((a, b) => a.start - b.start);
}

/**
 * Labels OCR garbled by a character ("Mame" for Name, "DOR" or "D0B" for DOB, "Fathers"). Only looked for on
 * pages recognised as an ID document, where a wrongly accepted label costs little and a missed one costs a name.
 * Each entry names a label definition and the squashed spellings it is compared with.
 */
const FUZZY_LABELS: { id: string; forms: string[] }[] = [
  { id: 'name', forms: ['name'] },
  { id: 'name-relation', forms: ['fathersname', 'mothersname', 'husbandsname', 'spousename', 'nameoffather', 'nameofmother', 'guardiansname', 'holdersname', 'fathers', 'mothers'] },
  { id: 'name-parts', forms: ['surname', 'givenname', 'givennames', 'firstname', 'lastname', 'fullname'] },
  { id: 'h-dob', forms: ['dob', 'dateofbirth', 'birthdate', 'yearofbirth'] },
  { id: 'address', forms: ['address', 'permanentaddress', 'presentaddress'] },
  { id: 'h-pan', forms: ['permanentaccountnumber'] },
  { id: 'h-aadhaar', forms: ['vid', 'aadhaar', 'aadhar'] },
  { id: 'h-passport', forms: ['passportno', 'passportnumber'] },
  { id: 'sex', forms: ['gender'] },
];
const defById = new Map(labelDefs.map((d) => [d.id, d]));

/** Edit budget for a fuzzy label: 4-letter labels only tolerate a look-alike swap (Mame/Name, not Same/Name). */
const fuzzyLimit = (form: string) => (form.length <= 4 ? 0.5 : allowedEdits(form.length));

function fuzzyLabelsInLine(line: Line, view: TextView, exact: LabelOcc[]): LabelOcc[] {
  const out: LabelOcc[] = [];
  const n = line.words.length;
  for (let i = 0; i < n; i++) {
    for (let size = 1; size <= 3 && i + size <= n; size++) {
      const sq = squashLoose(line.words.slice(i, i + size).map((w) => w.text).join(' '));
      if (sq.length < 3) continue;
      for (const { id, forms } of FUZZY_LABELS) {
        const def = defById.get(id);
        if (!def) continue;
        const form = forms.find((f) => Math.abs(f.length - sq.length) <= 1 && sq !== f && ocrDistance(sq, f) <= fuzzyLimit(f));
        if (!form) continue;
        const start = view.wordAt.indexOf(i);
        const end = view.wordAt.lastIndexOf(i + size - 1) + 1;
        if (start < 0 || end <= start) continue;
        if (exact.some((k) => start < k.end && k.start < end) || out.some((k) => start < k.end && k.start < end)) continue;
        if (!acceptable(def, view.text, start, end, i, line)) continue;
        out.push({ def, line: line.index, start, end, firstWord: i, lastWord: i + size - 1, bbox: unionBox(line.words.slice(i, i + size).map((w) => w.bbox)) });
      }
    }
  }
  return out;
}

function acceptable(def: LabelDef, text: string, start: number, end: number, firstWord: number, line: Line): boolean {
  if (def.notAfter) {
    const before = text.slice(0, start).trimEnd().split(/\s+/).pop()?.toLowerCase().replace(/[^\p{L}-]/gu, '') ?? '';
    if (def.notAfter.includes(before)) return false;
  }
  if (def.anchored) {
    const after = text.slice(end).trimStart();
    const punct = /^[:\-–—.]/.test(after) || /^[:\-–—]/.test(text.slice(end));
    // Within the first two words of the line, or followed by ":" / "-" (so "Name of the company" is skipped).
    if (!punct && firstWord > 1) return false;
    if (!punct && /^of\s/i.test(after)) return false;
  }
  void line;
  return true;
}

export interface LabelIndex {
  lines: Line[];
  views: TextView[];
  labels: LabelOcc[][]; // per line
  /** Does a label of this kind sit before the word on its line, or above it on the previous line? */
  hint(kind: HintKind, lineIndex: number, wordIndex: number): boolean;
}

export function buildLabelIndex(lines: Line[], options: { fuzzy?: boolean } = {}): LabelIndex {
  const views = lines.map((l) => lineView(l));
  const labels = lines.map((l, i) => findLabelsInLine(l, views[i], options.fuzzy === true));
  return {
    lines,
    views,
    labels,
    hint(kind, lineIndex, wordIndex) {
      // The closest label at or before the word on its own line decides.
      let nearest: LabelOcc | undefined;
      for (const o of labels[lineIndex] ?? []) if (o.firstWord <= wordIndex && (!nearest || o.firstWord >= nearest.firstWord)) nearest = o;
      if (nearest) return nearest.def.hint === kind;
      const above = labels[lineIndex - 1];
      if (!above?.length) return false;
      const wb = lines[lineIndex].words[wordIndex]?.bbox;
      if (!wb) return false;
      const prev = lines[lineIndex - 1];
      // Only a label directly above counts, and the value must sit under it (or just to its right).
      if (lines[lineIndex].bbox.y - (prev.bbox.y + prev.bbox.h) > prev.height * 1.5) return false;
      return above.some((o) => o.def.hint === kind && wb.x < o.bbox.x + o.bbox.w + prev.height * 6 && wb.x + wb.w > o.bbox.x - prev.height);
    },
  };
}

const hOverlap = (a: BBox, b: BBox) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0;

/** Words of a line after index `from`, cut at `stopX` and at a big horizontal gap. */
function takeWords(line: Line, from: number, opts: { stopX?: number; maxWords?: number; minX?: number }): Word[] {
  const out: Word[] = [];
  const gap = line.height * config.detect.valueGapFactor;
  for (let i = from; i < line.words.length; i++) {
    const w = line.words[i];
    if (opts.minX !== undefined && w.bbox.x + w.bbox.w < opts.minX) continue;
    if (opts.stopX !== undefined && w.bbox.x >= opts.stopX) break;
    const prev = out[out.length - 1];
    if (prev && w.bbox.x - (prev.bbox.x + prev.bbox.w) > gap) break;
    out.push(w);
    if (opts.maxWords && out.length >= opts.maxWords) break;
  }
  return out;
}

const isSeparatorOnly = (t: string) => /^[^\p{L}\p{N}]+$/u.test(t);

/** The words that follow a label on its own line (after the label itself and any ":" or "-"). */
function sameLineValue(idx: LabelIndex, occ: LabelOcc, next: LabelOcc | undefined): Word[] {
  const line = idx.lines[occ.line];
  const view = idx.views[occ.line];
  // A word that holds both the label and the value ("Name:Test") counts as value.
  let from = occ.lastWord + 1;
  const lastCharOfLabelWord = occ.lastWord >= 0 ? view.wordAt.lastIndexOf(occ.lastWord) : -1;
  if (lastCharOfLabelWord >= occ.end && /[\p{L}\p{N}]/u.test(view.text.slice(occ.end, lastCharOfLabelWord + 1))) from = occ.lastWord;
  // "Mother J : Name": a speck or a stray letter OCR read between the label and its colon is not the value; the value
  // starts after the colon (however far the colon sits from the label)
  const colon = line.words.findIndex((w, i) => i >= from && i <= from + 2 && /^[:：]$/.test(w.text.trim()));
  if (colon > from && line.words.slice(from, colon).every((w) => (w.text.match(/[\p{L}\p{N}]/gu) ?? []).length <= 1)) from = colon + 1;
  const words = takeWords(line, from, { stopX: next ? line.words[next.firstWord].bbox.x : undefined });
  // "Surname / Nom": what follows a "/" is the label's translation, so the value is on the next line.
  if (words.length && /^\/+$/.test(words[0].text) && !/[:]/.test(view.text.slice(occ.end))) return [];
  while (words.length && isSeparatorOnly(words[0].text)) words.shift();
  return words;
}

/** The line below the label, under it. Returns the first line that overlaps the label horizontally. */
function belowLine(idx: LabelIndex, occ: LabelOcc): Line | null {
  const lab = idx.lines[occ.line];
  for (let j = occ.line + 1; j < idx.lines.length; j++) {
    const l = idx.lines[j];
    const gap = l.bbox.y - (lab.bbox.y + lab.bbox.h);
    if (gap > lab.height * 2.5) return null;
    if (l.bbox.y + l.bbox.h <= lab.bbox.y + lab.bbox.h) continue; // same row (a column neighbour)
    if (l.words.some((w) => hOverlap(w.bbox, { ...occ.bbox, x: occ.bbox.x - lab.height, w: occ.bbox.w + lab.height * 2 }))) {
      // a line with a label of its own ("Employee ID: 0042") is the next field, not the value of this one
      if (l.words.some((w) => /[A-Za-z\p{L}][:：]$/u.test(w.text.trim()))) return null;
      return l;
    }
  }
  return null;
}

const hasDigit = (t: string) => /\d/.test(t);
const NAME_STOP = new Set(['of', 'the', 'and', 'as', 'per', 'on', 'is', 'no', 'not', 'to', 'for', 'in', 'at', 'by', 'a']);
const lettersOf = (t: string) => t.replace(/[^\p{L}]/gu, '');

/**
 * Clean the words of a name value: letters only, stop at digits or a known label. A leading stop word
 * ("the", "per", "not"...) means the text after the label is a sentence, not a name; but only words of
 * three or more letters count, so initials ("A. K. Sharma") and short names ("On Kumar") are kept.
 */
function nameWords(words: Word[], def: LabelDef): Word[] {
  const out: Word[] = [];
  const limit = def.maxWords ?? 6;
  for (const w of words) {
    if (hasDigit(w.text)) break;
    if (def.untilComma) {
      out.push(w);
      if (/[,;]$/.test(w.text)) break;
    } else out.push(w);
    if (out.length >= limit) break;
  }
  if (!out.length) return out;
  const first = lettersOf(out[0].text).toLowerCase();
  if (!first) return [];
  if (first.length >= 3 && NAME_STOP.has(first)) return [];
  if (!out.some((w) => lettersOf(w.text))) return [];
  // A lone stop word or a lone initial ("Name: No", "Name: A") is a blank field, not a name.
  if (out.length === 1 && (NAME_STOP.has(first) || first.length < 2)) return [];
  return out;
}

const COUNTRY = '(?:india|usa|u\\.s\\.a?\\.?|us|united\\s+states(?:\\s+of\\s+america)?|uk|u\\.k\\.|united\\s+kingdom|canada|australia)';
/** A PIN (6 digits, or "560 001") or US ZIP (5, or ZIP+4) that closes a line, optionally followed by a country. */
const PIN_OR_ZIP_AT_END = new RegExp(`(?<![\\d-])(?:\\d{6}|\\d{3}\\s\\d{3}|\\d{5}(?:-\\d{4})?)[.,;]?(?:[\\s,]+${COUNTRY}[.,;]?)?\\s*$`, 'iu');
const endsWithPin = (words: Word[]) => PIN_OR_ZIP_AT_END.test(words.map((w) => w.text).join(' '));

/** A line without the unsure words (confidence under 40, not digits) trailing it: OCR junk after the PIN must not hide it. */
function withoutJunkTail(words: Word[]): Word[] {
  let end = words.length;
  while (end > 1 && (words[end - 1].conf ?? 100) < 40 && !/\d{3,}/.test(words[end - 1].text)) end--;
  return end === words.length ? words : words.slice(0, end);
}

/**
 * Address: the rest of the label's line, then following lines until a line that ends in a PIN/ZIP, a
 * gap or the cap. A number in the middle of a line ("Flat 10001, MG Road", "123456 Main Street") does
 * not end the address, only a PIN/ZIP that is the last thing on a line does. `closed` tells whether a
 * PIN/ZIP ended it. `firstLine` replaces the label's own line value (used for the part after "S/O name,").
 */
function collectAddress(idx: LabelIndex, occ: LabelOcc, next: LabelOcc | undefined, firstLine?: Word[]): { words: Word[]; closed: boolean } {
  const { addressMaxLines, addressLineGapFactor } = config.detect;
  const out: Word[] = [];
  const startLine = idx.lines[occ.line];
  const first = withoutJunkTail(firstLine ?? sameLineValue(idx, occ, next));
  let linesTaken = 0;
  let prev = startLine;
  if (first.length) {
    out.push(...first);
    linesTaken++;
    if (endsWithPin(first)) return { words: out, closed: true };
  }
  const minX = occ.bbox.x - startLine.height * 2;
  for (let j = occ.line + 1; j < idx.lines.length && linesTaken < addressMaxLines; j++) {
    const l = idx.lines[j];
    const gap = l.bbox.y - (prev.bbox.y + prev.bbox.h);
    if (gap > prev.height * addressLineGapFactor) break;
    // A new labelled field ends the address.
    const lead = idx.labels[j].find((o) => o.firstWord === 0 && o.def.kind !== 'address');
    if (lead) break;
    const words = withoutJunkTail(takeWords(l, 0, { minX }));
    if (!words.length) break;
    out.push(...words);
    linesTaken++;
    prev = l;
    if (endsWithPin(words)) return { words: out, closed: true };
  }
  return { words: out, closed: false };
}

const addressWords = (idx: LabelIndex, occ: LabelOcc, next: LabelOcc | undefined): Word[] => collectAddress(idx, occ, next).words;

/** Findings from every value-bearing label on the page (names, addresses and the optional categories). */
export function labelFindings(idx: LabelIndex, enabled: (c: string) => boolean): Finding[] {
  const findings: Finding[] = [];
  idx.labels.forEach((occs) => {
    occs.forEach((occ, oi) => {
      const def = occ.def;
      if (def.kind === 'hint' || !def.category || !enabled(def.category)) return;
      const next = occs[oi + 1];
      // "नाम / Name:" holds the same label twice: only the last one owns the value.
      if (next && next.def.category === def.category && idx.lines[occ.line].words.slice(occ.lastWord + 1, next.firstWord).every((w) => isSeparatorOnly(w.text))) return;
      let words: Word[];
      if (def.kind === 'address') {
        words = addressWords(idx, occ, next);
      } else {
        words = sameLineValue(idx, occ, next);
        if (!words.length) {
          const below = belowLine(idx, occ);
          if (below) {
            const stopX = next && next.line === occ.line ? next.bbox.x : undefined;
            words = takeWords(below, 0, { minX: occ.bbox.x - below.height, stopX });
          }
        }
        if (def.kind === 'name') words = nameWords(words, def);
        else if (def.maxWords) words = words.slice(0, def.maxWords);
      }
      if (!words.length) return;
      findings.push({ category: def.category, wordIds: words.map((w) => w.id), source: 'label', confidence: def.kind === 'name' || def.kind === 'address' ? 0.75 : 0.7 });
      // "S/O Name, 12 Fake Street, Town 560001" without an Address label: what follows the name's comma
      // (and the lines below it) is an address when it runs on to a PIN/ZIP.
      if (def.id === 'name-so' && enabled('address') && words.length && /[,;]$/.test(words[words.length - 1].text)) {
        const rest = sameLineValue(idx, occ, next).slice(words.length);
        const addr = collectAddress(idx, occ, next, rest);
        if (addr.closed && addr.words.length) findings.push({ category: 'address', wordIds: addr.words.map((w) => w.id), source: 'label', confidence: 0.7 });
      }
    });
  });
  return findings;
}

/**
 * Value of an ad-hoc label (used by the card templates): for every line matching `re`, the text after
 * the match (or, with `includeMatch`, the whole line from the match on) as a finding of `category`.
 */
export function valueAfter(
  idx: LabelIndex,
  re: RegExp,
  opts: { category: Finding['category']; kind: 'name' | 'address' | 'value'; includeMatch?: boolean; maxWords?: number },
): Finding[] {
  const out: Finding[] = [];
  idx.lines.forEach((line, li) => {
    const view = idx.views[li];
    const m = new RegExp(re.source, re.flags.replace('g', '')).exec(view.text);
    if (!m) return;
    const span = wordsCovering(view, m.index, m.index + m[0].length);
    if (!span) return;
    const def: LabelDef = { id: 'template', kind: opts.kind, category: opts.category, patterns: [], maxWords: opts.maxWords };
    const first = opts.includeMatch ? 0 : span[0];
    const occ: LabelOcc = {
      def,
      line: li,
      start: m.index,
      end: m.index + (opts.includeMatch ? 0 : m[0].length),
      firstWord: first,
      lastWord: opts.includeMatch ? -1 : span[1],
      bbox: opts.includeMatch ? { x: line.words[0].bbox.x, y: line.bbox.y, w: 0, h: line.bbox.h } : unionBox(line.words.slice(span[0], span[1] + 1).map((w) => w.bbox)),
    };
    const next = idx.labels[li].find((o) => o.start >= m.index + m[0].length && o.def.id !== def.id && o.def.kind !== 'hint');
    let words: Word[];
    if (opts.kind === 'address') words = addressWords(idx, occ, next);
    else {
      words = sameLineValue(idx, occ, next);
      if (!words.length) {
        const below = belowLine(idx, occ);
        if (below) words = takeWords(below, 0, { minX: occ.bbox.x - below.height });
      }
      words = opts.kind === 'name' ? nameWords(words, def) : opts.maxWords ? words.slice(0, opts.maxWords) : words;
    }
    if (words.length) out.push({ category: opts.category, wordIds: words.map((w) => w.id), source: 'template', confidence: 0.8 });
  });
  return out;
}
