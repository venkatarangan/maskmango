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

const ASCENT = 0.88; // of the font size, above the baseline
const DESCENT = 0.22; // below it

/**
 * Words of one text-layer item as boxes in page pixels. `viewport` is the pdf.js viewport transform
 * (page rotation and scale). Each word gets its share of the item's width by glyph-width weights.
 */
export function textItemWords(item: TextItemLike, viewport: number[]): RawWord[] {
  const [a, b, c, d, e, f] = item.transform;
  const lenX = Math.hypot(a, b) || 1;
  const lenY = Math.hypot(c, d) || 1;
  const ux: [number, number] = [a / lenX, b / lenX];
  const uy: [number, number] = [c / lenY, d / lenY];
  const em = item.height || lenY;
  const chars = [...item.str];
  const total = chars.reduce((s, ch) => s + charWeight(ch), 0) || 1;
  const out: RawWord[] = [];

  let pos = 0; // weight consumed so far
  let i = 0;
  while (i < chars.length) {
    if (/\s/.test(chars[i])) {
      pos += charWeight(chars[i]);
      i++;
      continue;
    }
    const start = pos;
    let text = '';
    while (i < chars.length && !/\s/.test(chars[i])) {
      text += chars[i];
      pos += charWeight(chars[i]);
      i++;
    }
    const s0 = (start / total) * item.width;
    const s1 = (pos / total) * item.width;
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
    out.push({ text, bbox: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } });
  }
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
    for (const w of g) out.push({ id: out.length, text: w.text, bbox: w.bbox, line: lineIndex, ...(w.conf !== undefined ? { conf: w.conf } : {}) });
  });
  return out;
}

/** OCR words that do not repeat a text-layer word (IoU above the limit, or mostly inside one). */
export function dropDuplicateOcr(textWords: RawWord[], ocrWords: RawWord[], limit = config.ocr.mergeIou): RawWord[] {
  return ocrWords.filter((o) => !textWords.some((t) => iou(t.bbox, o.bbox) > limit || overlapShare(o.bbox, t.bbox) > 0.6));
}
