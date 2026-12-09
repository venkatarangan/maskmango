// Tiling for the scene detectors: a photo is searched in windows the size of the model's input, at several
// scales, so small faces and plates are not lost when a 12-megapixel photo is squeezed into 640 pixels.
import type { BBox } from '../types';

/** A level whose image is at most this many windows wide and tall is searched as one window. */
const FIT = 1.25;

export interface Size {
  width: number;
  height: number;
}

/** One window to look at: `src` in page pixels, resampled to `outW` x `outH` (= src x scale). */
export interface TileSpec {
  src: BBox;
  outW: number;
  outH: number;
  /** Output pixels per page pixel. */
  scale: number;
  /** Which pyramid level this belongs to (0 = full resolution). */
  level: number;
}

export interface TileOptions {
  /** Window size in output pixels (the model's input edge). */
  tile: number;
  /** Share of a window shared with its neighbour (0.2 = a fifth). */
  overlap: number;
  /** Photos whose long edge is below this get an enlarged level (2x) as well: tiny faces in a small picture. */
  enlargeBelow?: number;
  /** Scale of the first (finest) level; default 1. Objects that are big in the picture (plates in a 12-megapixel photo) are searched from half size. */
  startScale?: number;
  /** Do not produce levels whose scale is below this (page pixels would be thrown away). Default 0.05. */
  minScale?: number;
}

/** Start positions of windows of length `win` along `len`, stride `win * (1 - overlap)`, the last one flush with the end. */
export function windowStarts(len: number, win: number, overlap: number): number[] {
  if (len <= win) return [0];
  const stride = Math.max(1, win * (1 - overlap));
  const out: number[] = [];
  for (let p = 0; p + win < len; p += stride) out.push(p);
  out.push(len - win);
  return out;
}

/** The windows over an image at scale `k` (output pixels per page pixel); a level that fits in one window is a single window. */
export function levelTiles(size: Size, k: number, level: number, o: TileOptions): TileSpec[] {
  const sw = size.width * k;
  const sh = size.height * k;
  // Slightly oversized single windows avoid a second, mostly overlapping tile for an image just past the edge.
  if (sw <= o.tile * FIT && sh <= o.tile * FIT) {
    return [{ src: { x: 0, y: 0, w: size.width, h: size.height }, outW: Math.max(1, Math.round(sw)), outH: Math.max(1, Math.round(sh)), scale: k, level }];
  }
  const xs = windowStarts(sw, o.tile, o.overlap);
  const ys = windowStarts(sh, o.tile, o.overlap);
  const tiles: TileSpec[] = [];
  for (const y of ys) {
    for (const x of xs) {
      const w = Math.min(o.tile, sw - x);
      const h = Math.min(o.tile, sh - y);
      tiles.push({ src: { x: x / k, y: y / k, w: w / k, h: h / k }, outW: Math.max(1, Math.round(w)), outH: Math.max(1, Math.round(h)), scale: k, level });
    }
  }
  return tiles;
}

/**
 * The pyramid: full resolution, then halved, quartered, ... until the whole image fits in one window.
 * Small images also get a 2x level.
 */
export function planTiles(size: Size, o: TileOptions): TileSpec[] {
  const long = Math.max(size.width, size.height);
  const minScale = o.minScale ?? 0.05;
  const out: TileSpec[] = [];
  let level = 0;
  if (o.enlargeBelow && long < o.enlargeBelow) out.push(...levelTiles(size, 2, level++, o));
  let k = o.startScale ?? 1;
  for (;;) {
    out.push(...levelTiles(size, k, level++, o));
    if (long * k <= o.tile * FIT || k / 2 < minScale) break;
    k /= 2;
  }
  return out;
}

/** Maps a box found in a tile (output pixels) back to page pixels. */
export function tileToPage(box: BBox, t: TileSpec): BBox {
  return { x: t.src.x + box.x / t.scale, y: t.src.y + box.y / t.scale, w: box.w / t.scale, h: box.h / t.scale };
}

/** Maps a point found in a tile back to page pixels. */
export function pointToPage(p: { x: number; y: number }, t: TileSpec): { x: number; y: number } {
  return { x: t.src.x + p.x / t.scale, y: t.src.y + p.y / t.scale };
}
