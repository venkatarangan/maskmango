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
  const pad = Math.max(style.minPaddingPx, style.paddingRatio * box.h);
  const x0 = Math.max(0, Math.floor(box.x - pad));
  const y0 = Math.max(0, Math.floor(box.y - pad));
  const x1 = Math.min(bounds.width, Math.ceil(box.x + box.w + pad));
  const y1 = Math.min(bounds.height, Math.ceil(box.y + box.h + pad));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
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

/** Redacts boxes on a canvas, one region at a time (no full-page ImageData needed). Returns the padded rects used. */
export function redactCanvas(canvas: AnyCanvas, boxes: BBox[], style: RedactStyle, random: RandomFill = cryptoRandom): IntRect[] {
  const ctx = context2d(canvas, { willReadFrequently: true });
  const fill = parseHex(style.fill);
  const amplitude = config.redaction.noiseAmplitude[style.noise];
  const rects = boxes.map((b) => padBox(b, style, canvas)).filter((r) => r.w > 0 && r.h > 0);
  for (const r of rects) {
    const region = ctx.getImageData(r.x, r.y, r.w, r.h);
    redactImageData(region, [{ x: 0, y: 0, w: r.w, h: r.h }], fill, amplitude, random);
    ctx.putImageData(region, r.x, r.y);
  }
  return rects;
}

/** Every box to mask for the findings whose category is switched on. */
export function boxesForFindings(findings: Finding[], words: Word[], enabled?: (category: string) => boolean): BBox[] {
  return findings.filter((f) => !enabled || enabled(f.category)).flatMap((f) => findingBoxes(f, words));
}
