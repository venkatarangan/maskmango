// Canvas plumbing shared by the vision detectors: cutting a region out of a page raster at a chosen scale.
import { context2d, createCanvas, releaseCanvas, type AnyCanvas } from '../../canvas';
import { config } from '../../../config';
import type { BBox } from '../types';
import { lumaOf } from './frame';
import { adaptiveInk, type Ink } from './ink';
import type { Region } from './geometry';

/** The yield between heavy steps, so the page keeps painting and responding. */
export const yieldToMain = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** A new canvas holding `region` of `source` at region.scale. The caller releases it. */
export function cropRegion(source: AnyCanvas, region: Region): AnyCanvas {
  const w = Math.max(1, Math.round(region.w * region.scale));
  const h = Math.max(1, Math.round(region.h * region.scale));
  const out = createCanvas(w, h);
  const ctx = context2d(out, { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, region.x, region.y, region.w, region.h, 0, 0, w, h);
  return out;
}

/** Ink map of the whole page, reduced to the signature work size. */
export function pageInk(source: AnyCanvas): Ink {
  const k = Math.min(1, config.vision.signature.workLongEdge / Math.max(source.width, source.height));
  const crop = cropRegion(source, { x: 0, y: 0, w: source.width, h: source.height, scale: k });
  try {
    const img = context2d(crop, { willReadFrequently: true }).getImageData(0, 0, crop.width, crop.height);
    const luma = lumaOf(img.data, img.width, img.height);
    return adaptiveInk(luma.data, img.width, img.height, crop.width / source.width);
  } finally {
    releaseCanvas(crop);
  }
}

export const toBox = (b: { originX: number; originY: number; width: number; height: number }): BBox => ({ x: b.originX, y: b.originY, w: b.width, h: b.height });
