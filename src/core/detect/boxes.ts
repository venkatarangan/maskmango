import type { BBox, Finding, Word } from './types';
import { unionBox } from './text';

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};
const alnumCount = (t: string) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** A word OCR was unsure about, or one that is a speck: junk where a printed value should be. */
const weak = (w: Word, lineHeight: number) => (w.conf !== undefined && w.conf < 60) || w.bbox.h < lineHeight * 0.5 || alnumCount(w.text) < 2;

/**
 * The words of a name or value line without the junk OCR read from a hologram, a banner or a border: a word
 * that is unsure (or tiny, or has no letters) and stands apart from the rest of the line by more than three
 * median character widths is not part of the value. Words with no confidence (a PDF text layer) are never
 * dropped. Several lines may be given; each is judged on its own, and a line is never emptied.
 */
export function tightWords(words: Word[]): Word[] {
  const byLine = new Map<number, Word[]>();
  for (const w of words) {
    const list = byLine.get(w.line);
    if (list) list.push(w);
    else byLine.set(w.line, [w]);
  }
  const keep = new Set<Word>();
  for (const group of byLine.values()) {
    const sorted = [...group].sort((a, b) => a.bbox.x - b.bbox.x);
    const lineH = median(sorted.map((w) => w.bbox.h));
    const charW = median(sorted.filter((w) => w.text.length >= 2 && w.bbox.w > 0).map((w) => w.bbox.w / w.text.length)) || lineH * 0.5;
    const far = charW * 3;
    // a sliver (a rule or underline read as a word: a few pixels tall on a line of text) is never part of a value
    const kept = sorted.filter((w) => !(w.conf !== undefined && w.conf < 40 && alnumCount(w.text) < 2) && !(w.bbox.h < lineH * 0.3 && w.bbox.h <= 3));
    const base = kept.length ? kept : sorted;
    const strong = base.filter((w) => !weak(w, lineH));
    const survivors = base.filter((w) => {
      if (!weak(w, lineH) || !strong.length) return true;
      // gap to the nearest solid word of the line (unsure words next to each other do not vouch for one another)
      let gap = Infinity;
      for (const o of strong) {
        const b = o.bbox;
        gap = Math.min(gap, b.x >= w.bbox.x ? b.x - (w.bbox.x + w.bbox.w) : w.bbox.x - (b.x + b.w));
      }
      return gap <= far;
    });
    for (const w of survivors.length ? survivors : base) keep.add(w);
  }
  return words.filter((w) => keep.has(w));
}

/**
 * OCR on a soft picture sometimes reports a word box far wider than the word (a "1111" a whole card wide: it took in a rule
 * line or the edge). Such a box is put back where the word can be: the width its characters need, next to the word beside it.
 * Words of one line are judged against each other; a line of fewer than three words is left alone.
 */
export function sanitiseWidths(words: Word[]): Word[] {
  const byLine = new Map<number, Word[]>();
  for (const w of words) byLine.set(w.line, [...(byLine.get(w.line) ?? []), w]);
  const fixed = new Map<Word, Word>();
  for (const group of byLine.values()) {
    const sorted = [...group].sort((a, b) => a.bbox.x - b.bbox.x);
    if (sorted.length < 3) continue;
    const perChar = sorted.filter((w) => w.text.length >= 2 && w.bbox.w > 0).map((w) => w.bbox.w / w.text.length);
    if (perChar.length < 2) continue;
    const charW = median(perChar);
    sorted.forEach((w, i) => {
      if (w.text.length < 2 || w.bbox.w / w.text.length <= charW * 3.2) return;
      const expected = w.text.length * charW * 1.1;
      const right = sorted.slice(i + 1).find((o) => o.bbox.w / Math.max(1, o.text.length) <= charW * 3.2);
      const left = [...sorted.slice(0, i)].reverse().find((o) => o.bbox.w / Math.max(1, o.text.length) <= charW * 3.2);
      let x: number;
      if (right && w.bbox.x < right.bbox.x) x = right.bbox.x - charW - expected;
      else if (left) x = left.bbox.x + left.bbox.w + charW;
      else return;
      fixed.set(w, { ...w, bbox: { ...w.bbox, x: Math.max(0, x), w: expected } });
    });
  }
  return fixed.size ? words.map((w) => fixed.get(w) ?? w) : words;
}

/** The share of `inner` that lies inside `outer`. */
function shareInside(inner: BBox, outer: BBox): number {
  const w = Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, inner.w * inner.h) : 0;
}

/**
 * Merges line boxes that stack (a gap under 1.2 line heights, overlapping horizontally) into one box each, unless the
 * merged box would cover printing that is not part of the finding (the label beside a ragged first line): then the
 * lines stay apart.
 */
function blockBoxes(sorted: BBox[], foreign: BBox[]): BBox[] {
  const blocks: BBox[] = [];
  for (const b of sorted) {
    const last = blocks[blocks.length - 1];
    if (last && b.y - (last.y + last.h) <= Math.max(last.h, b.h) * 1.2 && Math.min(last.x + last.w, b.x + b.w) > Math.max(last.x, b.x)) {
      const merged = unionBox([last, b]);
      if (!foreign.some((f) => shareInside(f, merged) > 0.03 && shareInside(f, last) <= 0.03 && shareInside(f, b) <= 0.03)) {
        blocks[blocks.length - 1] = merged;
        continue;
      }
    }
    blocks.push(b);
  }
  return blocks;
}

/** A Virtual ID is printed as "VID: 1234 ...": the label belongs to the number, so it goes under the mask too. */
const ID_LABEL = /^(?:v[il1|]d|v[il1]o|v0d)[:;.]?$/i;
function withIdLabel(box: BBox, words: Word[], own: Set<number>): BBox {
  const mid = box.y + box.h / 2;
  let best: Word | null = null;
  for (const w of words) {
    if (own.has(w.id) || !ID_LABEL.test(w.text.trim())) continue;
    const b = w.bbox;
    const gap = box.x - (b.x + b.w);
    if (gap < -2 || gap > Math.max(b.h, box.h) * 2 || mid < b.y - b.h || mid > b.y + b.h * 2) continue;
    if (!best || b.x > best.bbox.x) best = w;
  }
  return best ? unionBox([box, best.bbox]) : box;
}

/**
 * The box of a finding's words on one line, cut where the words stand far apart: two cards scanned side by side share
 * text lines, and a finding with words on both (a template or a reading that ran across) must not become one bar over
 * the gap between them, hiding what is printed there. Far is more than six line heights.
 */
function lineSegments(words: Word[]): BBox[] {
  if (words.length < 2 || words.some((w) => w.sideways)) return [unionBox(words.map((w) => w.bbox))];
  const sorted = [...words].sort((a, b) => a.bbox.x - b.bbox.x);
  const far = median(sorted.map((w) => w.bbox.h)) * 6;
  const out: BBox[] = [];
  let run: BBox[] = [sorted[0].bbox];
  let right = sorted[0].bbox.x + sorted[0].bbox.w;
  for (const w of sorted.slice(1)) {
    if (w.bbox.x - right > far) {
      out.push(unionBox(run));
      run = [];
    }
    run.push(w.bbox);
    right = Math.max(right, w.bbox.x + w.bbox.w);
  }
  out.push(unionBox(run));
  return out;
}

/** One box per text line for a finding: the union of its words on that line. Box findings give their box. */
export function findingBoxes(finding: Finding, words: Word[]): BBox[] {
  if (finding.bbox && !finding.wordIds?.length) return [finding.bbox];
  if (finding.snapped?.length) return finding.snapped;
  const byId = new Map(words.map((w) => [w.id, w]));
  const found: Word[] = [];
  for (const id of finding.wordIds ?? []) {
    const w = byId.get(id);
    if (w) found.push(w);
  }
  const byLine = new Map<number, Word[]>();
  for (const w of sanitiseWidths(tightWords(found))) {
    const list = byLine.get(w.line) ?? [];
    list.push(w);
    byLine.set(w.line, list);
  }
  let boxes = [...byLine.values()].flatMap(lineSegments).sort((a, b) => a.y - b.y);
  if (finding.category === 'aadhaar') boxes = boxes.map((b) => withIdLabel(b, words, new Set(found.map((w) => w.id))));
  // An address is one block: its lines are masked as one rectangle (ragged line ends and the gaps between
  // lines are not left showing).
  if (finding.category === 'address' && boxes.length > 1) {
    const own = new Set(found.map((w) => w.id));
    boxes = blockBoxes(boxes, words.filter((w) => !own.has(w.id) && (w.conf ?? 100) >= 60 && /[A-Za-z0-9]{3,}/.test(w.text)).map((w) => w.bbox));
  }
  if (finding.bbox) boxes.push(finding.bbox);
  return boxes;
}
