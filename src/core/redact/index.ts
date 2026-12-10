// Redaction (spec C1): pad each box, destroy the pixels with a solid fill, then lay per-pixel noise
// over the fill so the result cannot be "inpainted" back. The pixel work is a pure function on
// ImageData; the canvas wrapper only cuts out the regions it needs.
import { config, type NoiseLevel } from '../../config';
import { findingBoxes } from '../detect/boxes';
import type { BBox, Finding, Word } from '../detect/types';
import { context2d, type AnyCanvas } from '../canvas';

export interface RedactStyle {
  /** "#rrggbb" */
  fill: string;
  noise: NoiseLevel;
  /** Padding as a share of the box's height. */
  paddingRatio: number;
  minPaddingPx: number;
}

export function defaultStyle(): RedactStyle {
  const r = config.redaction;
  return { fill: r.fill, noise: r.noise, paddingRatio: r.paddingRatio, minPaddingPx: r.minPaddingPx };
}

export interface IntRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [28, 28, 28];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The box grown by its padding, rounded outwards to whole pixels and kept inside the page. */
export function padBox(box: BBox, style: Pick<RedactStyle, 'paddingRatio' | 'minPaddingPx'>, bounds: { width: number; height: number }): IntRect {
  // a margin is about one line's worth: a tall block (an address) does not get a tall one that would run over its neighbours
  const pad = Math.max(style.minPaddingPx, Math.min(style.paddingRatio * box.h, style.minPaddingPx * 2));
  const x0 = Math.max(0, Math.floor(box.x - pad));
  const y0 = Math.max(0, Math.floor(box.y - pad));
  const x1 = Math.min(bounds.width, Math.ceil(box.x + box.w + pad));
  const y1 = Math.min(bounds.height, Math.ceil(box.y + box.h + pad));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/**
 * padBox, but the margin does not reach back over the printing ABOVE or to the LEFT of the box: that is where a field's
 * label stands (a caption above a value, "Name:" before it), and a label is not what is being masked. Below and to the
 * right the margin is free (the next line is usually further away, and loose OCR boxes need the room).
 * `others` are the boxes of the words that are not part of what is masked.
 */
export function padBoxAvoiding(box: BBox, style: Pick<RedactStyle, 'paddingRatio' | 'minPaddingPx'>, bounds: { width: number; height: number }, others: BBox[]): IntRect {
  const r = padBox(box, style, bounds);
  let { x, y } = r;
  const x1 = r.x + r.w;
  const y1 = r.y + r.h;
  for (const o of others) {
    const ox1 = o.x + o.w;
    const oy1 = o.y + o.h;
    // only words the margin reaches into, and that are not under the box itself
    if (ox1 <= x || o.x >= x1 || oy1 <= y || o.y >= y1) continue;
    const inX = Math.min(ox1, box.x + box.w) - Math.max(o.x, box.x);
    const inY = Math.min(oy1, box.y + box.h) - Math.max(o.y, box.y);
    if (inX > 0 && inY > 0) continue;
    if (inX > 0 && oy1 <= box.y + 1) y = Math.max(y, Math.ceil(Math.max(oy1, box.y) - 1)); // a caption right above: one pixel of margin (OCR boxes of small print are loose)
    else if (inY > 0 && ox1 <= box.x + 1) x = Math.max(x, Math.ceil(Math.max(ox1, box.x) - 1)); // a label before it on the line: likewise
  }
  return { x, y, w: Math.max(0, x1 - x), h: Math.max(0, y1 - y) };
}

export type RandomFill = (buf: Uint8Array) => void;

/** crypto.getRandomValues, in the 64 KiB pieces it allows. */
export const cryptoRandom: RandomFill = (buf) => {
  for (let i = 0; i < buf.length; i += 65536) crypto.getRandomValues(buf.subarray(i, Math.min(buf.length, i + 65536)) as Uint8Array<ArrayBuffer>);
};

interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Overwrites every pixel inside the rects with the fill colour plus grey noise of +/- `amplitude`
 * levels. Pixels outside the rects are not touched. Alpha becomes opaque.
 */
export function redactImageData(img: PixelBuffer, rects: IntRect[], fill: [number, number, number], amplitude: number, random: RandomFill = cryptoRandom): void {
  const { data, width, height } = img;
  const range = 2 * amplitude + 1;
  for (const r of rects) {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(width, r.x + r.w);
    const y1 = Math.min(height, r.y + r.h);
    if (x1 <= x0 || y1 <= y0) continue;
    const noise = new Uint8Array((x1 - x0) * (y1 - y0));
    if (amplitude > 0) random(noise);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      let p = (y * width + x0) * 4;
      for (let x = x0; x < x1; x++, p += 4) {
        const d = amplitude > 0 ? Math.floor((noise[n++] * range) / 256) - amplitude : 0;
        data[p] = fill[0] + d; // Uint8ClampedArray clamps to 0..255
        data[p + 1] = fill[1] + d;
        data[p + 2] = fill[2] + d;
        data[p + 3] = 255;
      }
    }
  }
}

/** Fills whole-pixel rects on a canvas with the redaction fill and noise, one region at a time (no full-page ImageData needed). */
export function redactRects(canvas: AnyCanvas, rects: IntRect[], style: Pick<RedactStyle, 'fill' | 'noise'>, random: RandomFill = cryptoRandom): void {
  const ctx = context2d(canvas, { willReadFrequently: true });
  const fill = parseHex(style.fill);
  const amplitude = config.redaction.noiseAmplitude[style.noise];
  for (const r of rects) {
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    const w = Math.min(canvas.width, r.x + r.w) - x;
    const h = Math.min(canvas.height, r.y + r.h) - y;
    if (w <= 0 || h <= 0) continue;
    const region = ctx.getImageData(x, y, w, h);
    redactImageData(region, [{ x: 0, y: 0, w, h }], fill, amplitude, random);
    ctx.putImageData(region, x, y);
  }
}

/** Redacts boxes on a canvas, each grown by its padding. Returns the padded rects used. */
export function redactCanvas(canvas: AnyCanvas, boxes: BBox[], style: RedactStyle, random: RandomFill = cryptoRandom): IntRect[] {
  const rects = boxes.map((b) => padBox(b, style, canvas)).filter((r) => r.w > 0 && r.h > 0);
  redactRects(canvas, rects, style, random);
  return rects;
}

/** A hand-drawn box as whole pixels, clipped to the page. It is masked exactly as drawn (no padding). */
export function exactRect(box: BBox, bounds: { width: number; height: number }): IntRect {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(bounds.width, Math.ceil(box.x + box.w));
  const y1 = Math.min(bounds.height, Math.ceil(box.y + box.h));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Every box to mask for the findings whose category is switched on. */
export function boxesForFindings(findings: Finding[], words: Word[], enabled?: (category: string) => boolean): BBox[] {
  return findings.filter((f) => !enabled || enabled(f.category)).flatMap((f) => findingBoxes(f, words));
}
