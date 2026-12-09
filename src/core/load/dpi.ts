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

export interface PageImages {
  count: number;
  /** The picture covering the most area, if any. */
  largest: { pixelsW: number; pixelsH: number; widthPt: number; heightPt: number; areaPt2: number } | null;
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
  const result: PageImages = { count: 0, largest: null };
  const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  if (OPS.paintImageXObjectRepeat !== undefined) imageOps.add(OPS.paintImageXObjectRepeat);
  if (OPS.paintJpegXObject !== undefined) imageOps.add(OPS.paintJpegXObject);

  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) ctm = multiply(args as number[], ctm);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = (args as unknown[] | undefined)?.[0];
      if (Array.isArray(m) && m.length >= 6) ctm = multiply(m as number[], ctm);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? IDENTITY;
    else if (imageOps.has(fn)) {
      result.count++;
      const size = sizeOf(args);
      const widthPt = Math.hypot(ctm[0], ctm[1]);
      const heightPt = Math.hypot(ctm[2], ctm[3]);
      const areaPt2 = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
      if (size && (!result.largest || areaPt2 > result.largest.areaPt2)) result.largest = { pixelsW: size[0], pixelsH: size[1], widthPt, heightPt, areaPt2 };
    }
  }
  return result;
}

/** Does one picture cover more than the configured share of the page? Then the page is (partly) a scan. */
export function hasLargeImage(images: PageImages, pageWidthPt: number, pageHeightPt: number, ratio = config.ocr.pdfLargeImageAreaRatio): boolean {
  return !!images.largest && images.largest.areaPt2 > ratio * pageWidthPt * pageHeightPt;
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
