// Pure helpers shared by the loaders: boxes, text-layer items -> words, line grouping, OCR/text merge.
import { config } from '../../config';
import type { BBox, Word } from '../detect/types';

/** A word before ids and lines are assigned. */
export interface RawWord {
  text: string;
  bbox: BBox;
  conf?: number;
  /** Line number from the OCR engine, when it gave one. */
  line?: number;
  /** A word read from a quarter-turned copy: `bbox` is in that copy's frame (where its lines run left to right), this is where it is on the page. */
  pageBox?: BBox;
}

export type Matrix = [number, number, number, number, number, number];

/** a x b: apply b first, then a (same convention as pdf.js Util.transform). */
export function multiply(a: number[], b: number[]): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function iou(a: BBox, b: BBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

function overlapShare(inner: BBox, outer: BBox): number {
  const w = Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y);
  return w > 0 && h > 0 ? (w * h) / (inner.w * inner.h) : 0;
}

// ---- text layer ----

/** Rough glyph widths (Helvetica-like, in em) used to split a text item's width between its words. */
export function charWeight(ch: string): number {
  if ('ijl.,:;|!\'`'.includes(ch)) return 0.25;
  if ('frt()[]{}-"/\\*'.includes(ch)) return 0.35;
  if (ch === ' ') return 0.28;
  if (ch === 'm' || ch === 'M') return 0.83;
  if (ch === 'w') return 0.72;
  if (ch === 'W') return 0.94;
  if (/[0-9]/.test(ch)) return 0.56;
  if (/\p{Lu}/u.test(ch)) return 0.68;
  return 0.5;
}

export interface TextItemLike {
  str: string;
  /** PDF text matrix in user space: [a b c d e f], origin at the baseline start. */
  transform: number[];
  /** Advance width in user space units (points). */
  width: number;
  /** Font size in user space units. */
  height: number;
}

/** Width of a string in any consistent unit (e.g. canvas measureText at a fixed font size). */
export type TextMeasure = (text: string) => number;

const ASCENT = 0.88; // of the font size, above the baseline
const DESCENT = 0.22; // below it
/** Words cut out of a multi-word item get this much room on each inner side (in em), to absorb width drift. */
export const WORD_PAD_EM = 0.3;

/**
 * Words of one text-layer item as boxes in page pixels. `viewport` is the pdf.js viewport transform
 * (page rotation and scale). Each word gets its share of the item's width: from `measure` (canvas
 * measureText with the item's font) when given and usable, else from rough Helvetica-like glyph weights.
 * The item's own start and end are exact; the edges between words get ~0.3 em of extra room, because
 * the real font's widths differ from what we measure and a mask must not stop short of a glyph.
 */
export function textItemWords(item: TextItemLike, viewport: number[], measure?: TextMeasure): RawWord[] {
  const [a, b, c, d, e, f] = item.transform;
  const lenX = Math.hypot(a, b) || 1;
  const lenY = Math.hypot(c, d) || 1;
  const ux: [number, number] = [a / lenX, b / lenX];
  const uy: [number, number] = [c / lenY, d / lenY];
  const em = item.height || lenY;
  const chars = [...item.str];

  // Position (0..1 of the item's width) at each character boundary.
  let fraction: (n: number) => number;
  const fullWidth = measure ? measure(item.str) : 0;
  if (measure && Number.isFinite(fullWidth) && fullWidth > 0) {
    const cache = new Map<number, number>();
    fraction = (n) => {
      if (n <= 0) return 0;
      if (n >= chars.length) return 1;
      let v = cache.get(n);
      if (v === undefined) {
        v = Math.min(1, Math.max(0, measure(chars.slice(0, n).join('')) / fullWidth));
        cache.set(n, v);
      }
      return v;
    };
  } else {
    const prefix = [0];
    for (const ch of chars) prefix.push(prefix[prefix.length - 1] + charWeight(ch));
    const total = prefix[prefix.length - 1] || 1;
    fraction = (n) => prefix[Math.min(Math.max(n, 0), chars.length)] / total;
  }

  // Word spans as [first char, end char).
  const spans: [number, number][] = [];
  for (let i = 0; i < chars.length; ) {
    if (/\s/.test(chars[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < chars.length && !/\s/.test(chars[i])) i++;
    spans.push([start, i]);
  }

  const out: RawWord[] = [];
  const pad = spans.length > 1 ? WORD_PAD_EM * em : 0;
  spans.forEach(([i0, i1], k) => {
    const s0 = Math.max(0, fraction(i0) * item.width - (k > 0 ? pad : 0));
    const s1 = Math.min(item.width, fraction(i1) * item.width + (k < spans.length - 1 ? pad : 0));
    const corners: [number, number][] = [];
    for (const s of [s0, s1]) {
      for (const up of [-DESCENT * em, ASCENT * em]) {
        const ux0 = e + ux[0] * s + uy[0] * up;
        const uy0 = f + ux[1] * s + uy[1] * up;
        corners.push([viewport[0] * ux0 + viewport[2] * uy0 + viewport[4], viewport[1] * ux0 + viewport[3] * uy0 + viewport[5]]);
      }
    }
    const xs = corners.map((p) => p[0]);
    const ys = corners.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    out.push({ text: chars.slice(i0, i1).join(''), bbox: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } });
  });
  return out;
}

// ---- lines ----

const centreY = (b: BBox) => b.y + b.h / 2;

/**
 * Groups words into lines by baseline proximity, orders them top to bottom and left to right, and
 * numbers them. Words that already carry a line number from OCR keep their grouping.
 */
export function groupIntoLines(raw: RawWord[], sameLineFactor = config.detect.sameLineFactor): Word[] {
  const items = raw.filter((w) => w.text.trim() && w.bbox.w > 0 && w.bbox.h > 0);
  const sorted = [...items].sort((p, q) => centreY(p.bbox) - centreY(q.bbox));
  const lines: { cy: number; h: number; words: RawWord[] }[] = [];
  for (const w of sorted) {
    const cy = centreY(w.bbox);
    const cur = lines[lines.length - 1];
    if (cur && Math.abs(cy - cur.cy) <= sameLineFactor * Math.min(w.bbox.h, cur.h)) {
      cur.words.push(w);
      cur.cy += (cy - cur.cy) / cur.words.length; // running mean
      cur.h = Math.min(cur.h, w.bbox.h) || cur.h;
    } else lines.push({ cy, h: w.bbox.h, words: [w] });
  }
  lines.sort((p, q) => p.cy - q.cy);
  const out: Word[] = [];
  lines.forEach((l, lineIndex) => {
    l.words.sort((p, q) => p.bbox.x - q.bbox.x);
    for (const w of l.words) out.push({ id: out.length, text: w.text, bbox: w.bbox, line: lineIndex, ...(w.conf !== undefined ? { conf: w.conf } : {}) });
  });
  return out;
}

/** Numbers OCR words, keeping the engine's own lines (ordered top to bottom). */
export function wordsFromOcr(raw: RawWord[]): Word[] {
  const kept = raw.filter((w) => w.text.trim() && w.bbox.w > 0 && w.bbox.h > 0);
  const byLine = new Map<number, RawWord[]>();
  for (const w of kept) {
    const k = w.line ?? -1;
    const list = byLine.get(k) ?? [];
    list.push(w);
    byLine.set(k, list);
  }
  if (byLine.has(-1)) return groupIntoLines(kept);
  const groups = [...byLine.values()].sort((p, q) => centreY(p[0].bbox) - centreY(q[0].bbox));
  const out: Word[] = [];
  groups.forEach((g, lineIndex) => {
    g.sort((p, q) => p.bbox.x - q.bbox.x);
    for (const w of g) out.push({ id: out.length, text: w.text, bbox: w.bbox, line: lineIndex, ...(w.conf !== undefined ? { conf: w.conf } : {}), ...(w.pageBox ? { pageBox: w.pageBox } : {}) });
  });
  return out;
}

/**
 * Some PDFs draw their text twice, the second copy a pixel or two off, to fake bold (UIDAI's e-Aadhaar letter does).
 * The text layer then holds every word twice and a number reads "7 7 4 4 1 1 ...", which no rule recognises. A word
 * with the same text as an earlier one and nearly the same box is that copy: it is dropped.
 */
export function dropRepeatedWords(words: RawWord[]): RawWord[] {
  const out: RawWord[] = [];
  const near = (a: BBox, b: BBox) => {
    const tol = Math.max(2, Math.min(a.h, b.h) * 0.25);
    return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.w - b.w) <= tol && Math.abs(a.h - b.h) <= tol;
  };
  for (const w of words) {
    // only recent words can be the copy (each string is drawn twice in a row); a bounded look-back keeps this linear
    let dup = false;
    for (let i = out.length - 1; i >= Math.max(0, out.length - 64); i--) {
      if (out[i].text === w.text && near(out[i].bbox, w.bbox)) {
        dup = true;
        break;
      }
    }
    if (!dup) out.push(w);
  }
  return out;
}

/** OCR words that do not repeat a text-layer word (IoU above the limit, or mostly inside one). */
export function dropDuplicateOcr(textWords: RawWord[], ocrWords: RawWord[], limit = config.ocr.mergeIou): RawWord[] {
  return ocrWords.filter((o) => !textWords.some((t) => iou(t.bbox, o.bbox) > limit || overlapShare(o.bbox, t.bbox) > 0.6));
}
