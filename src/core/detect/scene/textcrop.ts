// Turns a detected text region into something Tesseract reads well: the rotated box straightened, enlarged so
// the line is about 48 px tall (capitals roughly 30 px, where the LSTM engine is at its best), padded, reduced to
// grey with the contrast stretched, and made dark-on-light. Words found in the crop are mapped back to the page.
import type { BBox } from '../types';
import { outputBoxToPage, padRect, straightenTransform, type RotRect } from './geometry';
import type { Pixels, Raster } from './raster';

export interface CropOptions {
  /** Line height of the crop in pixels. */
  lineHeight: number;
  /** Never enlarge more than this. */
  maxScale: number;
  /** Never make the crop wider than this many pixels. */
  maxWidth: number;
  /** Padding around the rectangle, as a share of its height. */
  pad: number;
}

export const DEFAULT_CROP: CropOptions = { lineHeight: 48, maxScale: 5, maxWidth: 2600, pad: 0.2 };

export interface PreparedCrop {
  /** Grey RGBA pixels, dark text on a light ground. */
  pixels: Pixels;
  /** page -> crop transform (canvas order); `cropBoxToPage` inverts it. */
  transform: [number, number, number, number, number, number];
  /** The padded rectangle that was cut out, in page pixels. */
  rect: RotRect;
}

/** Grey level of an RGBA pixel. */
const luma = (d: Uint8ClampedArray, i: number) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;

/** Stretches contrast between the 2nd and 98th percentile and makes the text dark on a light ground (in place). */
export function normaliseContrast(px: Pixels): { inverted: boolean } {
  const { data, width, height } = px;
  const n = width * height;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[luma(data, i * 4)]++;
  const at = (q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= q * n) return v;
    }
    return 255;
  };
  const lo = at(0.02);
  const hi = Math.max(lo + 1, at(0.98));
  // Background = the border ring's median: text is the minority and lies inside it.
  const ring: number[] = [];
  const t = Math.max(1, Math.round(Math.min(width, height) * 0.08));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < t || y < t || x >= width - t || y >= height - t) ring.push(luma(data, (y * width + x) * 4));
    }
  }
  ring.sort((a, b) => a - b);
  const bg = ring.length ? ring[ring.length >> 1] : 255;
  const inverted = (bg - lo) / (hi - lo) < 0.5;
  for (let i = 0; i < n; i++) {
    let v = ((luma(data, i * 4) - lo) * 255) / (hi - lo);
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    if (inverted) v = 255 - v;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { inverted };
}

/** Straighten, enlarge and clean up one region. Returns null for regions too small or odd to be worth reading. */
export function prepareCrop(raster: Raster, region: RotRect, o: CropOptions = DEFAULT_CROP, stretch = true): PreparedCrop | null {
  if (region.w < 4 || region.h < 3) return null;
  const rect = padRect(region, region.h * o.pad * 1.5, region.h * o.pad);
  const k = Math.min(o.maxScale, o.lineHeight / region.h, o.maxWidth / rect.w);
  const outW = Math.max(8, Math.round(rect.w * k));
  const outH = Math.max(8, Math.round(rect.h * k));
  const pixels = raster.straighten(rect, outW, outH);
  if (stretch) normaliseContrast(pixels);
  return { pixels, transform: straightenTransform(rect, outW, outH), rect };
}

/** A word box in the crop's pixels, as the box it covers on the page. */
export function cropBoxToPage(crop: PreparedCrop, box: BBox): BBox {
  return outputBoxToPage(crop.transform, box);
}
