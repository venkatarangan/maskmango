// Reads a PDF page's operator list to find the pictures on it: how large they are on the page and how
// many pixels they hold, which gives the effective DPI of a scanned page (spec A4).
import { config, type DpiMode } from '../../config';
import { multiply, type Matrix } from './geometry';

/** The subset of pdf.js's OPS table used here (passed in so this file stays free of the pdf.js import). */
export interface OpsTable {
  save: number;
  restore: number;
  transform: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  paintImageMaskXObject: number;
  paintImageXObjectRepeat?: number;
  paintJpegXObject?: number;
}

export interface OperatorListLike {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

/** One picture as placed on the page: its pixel size and the matrix that maps the unit square onto the page. */
export interface PlacedImage {
  pixelsW: number;
  pixelsH: number;
  /** Current transformation matrix when it was painted (PDF user space, y up). */
  ctm: Matrix;
}

export interface PageImages {
  count: number;
  /** The picture covering the most area, if any. */
  largest: { pixelsW: number; pixelsH: number; widthPt: number; heightPt: number; areaPt2: number } | null;
  /** Every picture painted on the page (with a known size). */
  placed: PlacedImage[];
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function sizeOf(args: unknown): [number, number] | null {
  const a = args as unknown[] | undefined;
  if (!a) return null;
  if (typeof a[1] === 'number' && typeof a[2] === 'number') return [a[1], a[2]];
  const first = a[0] as { width?: number; height?: number } | undefined;
  if (first && typeof first.width === 'number' && typeof first.height === 'number') return [first.width, first.height];
  return null;
}

/** Walks the operators tracking the current transformation matrix (save/restore/transform). */
export function scanImages(ops: OperatorListLike, OPS: OpsTable): PageImages {
  let ctm: Matrix = IDENTITY;
  const stack: Matrix[] = [];
  const result: PageImages = { count: 0, largest: null, placed: [] };
  const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  if (OPS.paintImageXObjectRepeat !== undefined) imageOps.add(OPS.paintImageXObjectRepeat);
  if (OPS.paintJpegXObject !== undefined) imageOps.add(OPS.paintJpegXObject);

  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) ctm = multiply(ctm, args as number[]); // a later "cm" applies first, to the already-moved coordinate system
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = (args as unknown[] | undefined)?.[0];
      if (Array.isArray(m) && m.length >= 6) ctm = multiply(ctm, m as number[]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? IDENTITY;
    else if (imageOps.has(fn)) {
      result.count++;
      const size = sizeOf(args);
      const widthPt = Math.hypot(ctm[0], ctm[1]);
      const heightPt = Math.hypot(ctm[2], ctm[3]);
      const areaPt2 = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
      if (size) result.placed.push({ pixelsW: size[0], pixelsH: size[1], ctm });
      if (size && (!result.largest || areaPt2 > result.largest.areaPt2)) result.largest = { pixelsW: size[0], pixelsH: size[1], widthPt, heightPt, areaPt2 };
    }
  }
  return result;
}

/** Does one picture cover more than the configured share of the page? Then the page is (partly) a scan. */
export function hasLargeImage(images: PageImages, pageWidthPt: number, pageHeightPt: number, ratio = config.ocr.pdfLargeImageAreaRatio): boolean {
  return !!images.largest && images.largest.areaPt2 > ratio * pageWidthPt * pageHeightPt;
}

/** A box in page raster pixels. */
export interface RasterRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A picture's place in the raster, and how many of its own pixels fall on one raster pixel. */
export interface ImageRegion extends RasterRect {
  native: number;
}

/**
 * Pictures on a page that may hold text worth reading: at least `minAreaShare` of the page, or at least
 * `minEdgePx` on both edges, as drawn in the raster. `viewport` is the pdf.js viewport transform (scale
 * and rotation). Largest first; rects are clipped to the raster.
 */
export function ocrImageRegions(
  images: PageImages,
  viewport: number[],
  raster: { width: number; height: number },
  minAreaShare = config.ocr.pdfImageMinAreaRatio,
  minEdgePx = config.ocr.pdfImageMinEdgePx,
): ImageRegion[] {
  const out: ImageRegion[] = [];
  for (const img of images.placed) {
    const m = multiply(viewport, img.ctm);
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      xs.push(m[0] * u + m[2] * v + m[4]);
      ys.push(m[1] * u + m[3] * v + m[5]);
    }
    const x0 = Math.max(0, Math.min(...xs));
    const y0 = Math.max(0, Math.min(...ys));
    const x1 = Math.min(raster.width, Math.max(...xs));
    const y1 = Math.min(raster.height, Math.max(...ys));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) continue;
    // the picture's own pixels per raster pixel (a sharp photo pasted small has more detail than the page raster shows)
    const native = Math.max(img.pixelsW, img.pixelsH) / Math.max(1, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
    if ((w * h) / (raster.width * raster.height) >= minAreaShare || (w >= minEdgePx && h >= minEdgePx)) out.push({ x: x0, y: y0, w, h, native });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h);
}

export function effectiveDpi(images: PageImages): number | null {
  const l = images.largest;
  if (!l || l.widthPt <= 0) return null;
  return l.pixelsW / (l.widthPt / 72);
}

/**
 * The DPI to render a page at. "Same as original" follows the main picture of a scanned page (clamped);
 * digital pages and unknowns use the fallback. Small / Medium / Large are fixed presets.
 */
export function resolveDpi(mode: DpiMode, images: PageImages, scanned: boolean): number {
  const pdf = config.output.pdf;
  if (mode !== 'original') return pdf.presets[mode];
  const dpi = scanned ? effectiveDpi(images) : null;
  if (dpi === null || !Number.isFinite(dpi)) return pdf.fallbackDpi;
  return Math.round(Math.min(pdf.originalDpiClamp.max, Math.max(pdf.originalDpiClamp.min, dpi)));
}
