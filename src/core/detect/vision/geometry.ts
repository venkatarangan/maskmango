// Pure geometry for the vision detectors: tiles, merging overlapping detections, padding. No canvases, no
// browser APIs, so all of it is unit-tested in Node.
import { config } from '../../../config';
import type { BBox } from '../types';

export interface Size {
  width: number;
  height: number;
}

/** A part of the page to look at, and how much it is scaled before detection (output pixels per page pixel). */
export interface Region extends BBox {
  scale: number;
}

export const area = (b: BBox) => Math.max(0, b.w) * Math.max(0, b.h);

export function intersection(a: BBox, b: BBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Intersection over union (0..1). */
export function iou(a: BBox, b: BBox): number {
  const i = intersection(a, b);
  return i ? i / (area(a) + area(b) - i) : 0;
}

/** Share of the smaller box that lies inside the other (1 = one box contains the other). */
export function containment(a: BBox, b: BBox): number {
  const i = intersection(a, b);
  const m = Math.min(area(a), area(b));
  return m > 0 ? i / m : 0;
}

export interface Detection {
  box: BBox;
  score: number;
  /** How many raw detections were merged into this one (set by `cluster`). */
  votes?: number;
}

/**
 * Greedy non-maximum suppression: the best-scoring detection stays and swallows the ones that overlap it
 * (intersection over union above `overlap`, or almost contained in it: a tile sees a part of a face the
 * full image sees whole). Tiles of the same face then give one box, the best one. `votes` counts what
 * each kept detection swallowed (itself included).
 */
export function nms(detections: Detection[], overlap: number = config.vision.face.nmsOverlap, contained = 0.7): Detection[] {
  const sorted = [...detections].sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const d of sorted) {
    const owner = kept.find((k) => iou(k.box, d.box) > overlap || containment(k.box, d.box) > contained);
    if (owner) owner.votes = (owner.votes ?? 1) + 1;
    else kept.push({ ...d, votes: 1 });
  }
  return kept;
}

/**
 * Which merged detections are faces. The model is run at a low threshold on many overlapping tiles so that
 * a small, faded ID photo is found; a clothing fold or a patch of texture scores low too, but in one or
 * two tiles only. So a detection counts when it is confident (`strong`), or when it is fairly confident
 * (`weak`) and several overlapping tiles agree (`weakVotes`).
 */
export function acceptFaces(merged: Detection[], rule: { strong: number; weak: number; weakVotes: number } = config.vision.face.accept): Detection[] {
  return merged.filter((d) => d.score >= rule.strong || (d.score >= rule.weak && (d.votes ?? 1) >= rule.weakVotes));
}

const clampBox = (b: BBox, size: Size): BBox => {
  const x0 = Math.max(0, Math.min(size.width, b.x));
  const y0 = Math.max(0, Math.min(size.height, b.y));
  const x1 = Math.max(0, Math.min(size.width, b.x + b.w));
  const y1 = Math.max(0, Math.min(size.height, b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
export { clampBox };

/**
 * `cols` x `rows` overlapping tiles covering the page. `overlap` is the share of a tile shared with its
 * neighbour (0.25 = a quarter), so something cut by one tile edge sits whole in the next tile.
 */
export function tileRects(size: Size, cols: number, rows: number, overlap: number): BBox[] {
  const tw = size.width / (cols - (cols - 1) * overlap);
  const th = size.height / (rows - (rows - 1) * overlap);
  const out: BBox[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = cols === 1 ? 0 : Math.min(size.width - tw, c * tw * (1 - overlap));
      const y = rows === 1 ? 0 : Math.min(size.height - th, r * th * (1 - overlap));
      out.push({ x: Math.max(0, x), y: Math.max(0, y), w: Math.min(tw, size.width), h: Math.min(th, size.height) });
    }
  }
  return out;
}

export interface ScanPass {
  name: 'full' | 'tiles' | 'upscale';
  regions: Region[];
}

/**
 * The order in which a page is searched for QR codes and barcodes: the whole page (reduced when huge),
 * then 2 x 2 overlapping tiles (a small code in a big scan), then the page enlarged (a tiny code). The
 * caller stops at the first pass that finds something. `noUpscale` leaves the enlarged pass out (long documents).
 */
export function barcodeScanPlan(size: Size, opts: { fullPassOnly?: boolean; noUpscale?: boolean } = {}): ScanPass[] {
  const b = config.vision.barcode;
  const long = Math.max(size.width, size.height);
  const fullScale = Math.min(1, b.fullMaxLongEdge / long);
  const passes: ScanPass[] = [{ name: 'full', regions: [{ x: 0, y: 0, w: size.width, h: size.height, scale: fullScale }] }];
  if (opts.fullPassOnly) return passes;
  passes.push({ name: 'tiles', regions: tileRects(size, b.tiles.cols, b.tiles.rows, b.tiles.overlap).map((t) => ({ ...t, scale: Math.min(1, b.fullMaxLongEdge / Math.max(t.w, t.h)) })) });
  if (opts.noUpscale) return passes;
  if (long * b.upscale <= b.maxUpscaledLongEdge) {
    passes.push({ name: 'upscale', regions: [{ x: 0, y: 0, w: size.width, h: size.height, scale: b.upscale }] });
  } else {
    // Too big to enlarge whole: enlarge each tile instead, as far as the limit allows.
    passes.push({
      name: 'upscale',
      regions: tileRects(size, b.tiles.cols, b.tiles.rows, b.tiles.overlap).map((t) => ({ ...t, scale: Math.max(1, Math.min(b.upscale, b.maxUpscaledLongEdge / Math.max(t.w, t.h))) })),
    });
  }
  return passes;
}

/** The corner points of a code as a box, grown by `ratio` of its longer side (the quiet zone), kept on the page. */
export function cornersToBox(points: { x: number; y: number }[], size: Size, ratio: number = config.vision.barcode.paddingRatio): BBox | null {
  if (!points.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0 + y0 + x1 + y1)) return null;
  const pad = ratio * Math.max(x1 - x0, y1 - y0);
  const box = clampBox({ x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad }, size);
  return box.w > 0 && box.h > 0 ? box : null;
}

/** Barcodes found in overlapping passes are one barcode: merge boxes that overlap a lot. */
export function mergeBoxes(boxes: BBox[], overlap = 0.5): BBox[] {
  const out: BBox[] = [];
  for (const b of boxes) {
    const i = out.findIndex((o) => iou(o, b) > overlap || containment(o, b) > 0.8);
    if (i < 0) out.push({ ...b });
    else {
      const o = out[i];
      const x0 = Math.min(o.x, b.x);
      const y0 = Math.min(o.y, b.y);
      out[i] = { x: x0, y: y0, w: Math.max(o.x + o.w, b.x + b.w) - x0, h: Math.max(o.y + o.h, b.y + b.h) - y0 };
    }
  }
  return out;
}

export interface FaceGridStep {
  /** null: the whole page. */
  grid: { cols: number; rows: number } | null;
  regions: Region[];
}

/**
 * Where the face detector looks: the whole page, then overlapping tile grids (finer ones only on larger
 * pages). Every region is scaled so its longer side is at most `tileMaxEdge` pixels.
 */
export function faceScanPlan(size: Size, opts: { maxGrid?: number } = {}): FaceGridStep[] {
  const f = config.vision.face;
  const long = Math.max(size.width, size.height);
  const scaled = (b: BBox): Region => ({ ...b, scale: Math.min(1, f.tileMaxEdge / Math.max(b.w, b.h)) });
  const steps: FaceGridStep[] = [{ grid: null, regions: [scaled({ x: 0, y: 0, w: size.width, h: size.height })] }];
  for (const g of f.grids) {
    if (long < g.minLongEdge) continue;
    if (opts.maxGrid && Math.max(g.cols, g.rows) > opts.maxGrid) continue;
    steps.push({ grid: { cols: g.cols, rows: g.rows }, regions: tileRects(size, g.cols, g.rows, f.tileOverlap).map(scaled) });
  }
  return steps;
}

/**
 * The mask for a detected face: the face box grown sideways (each side), upwards (hair) and downwards
 * (chin), kept on the page.
 */
export function expandFace(face: BBox, size: Size, e: { side: number; up: number; down: number } = config.vision.face.expand): BBox {
  return clampBox({ x: face.x - face.w * e.side, y: face.y - face.h * e.up, w: face.w * (1 + 2 * e.side), h: face.h * (1 + e.up + e.down) }, size);
}

/** Is this box shaped like a face (not a sliver)? */
export function plausibleFace(b: BBox): boolean {
  if (b.w <= 0 || b.h <= 0) return false;
  const r = b.w / b.h;
  return r >= config.vision.face.minAspect && r <= config.vision.face.maxAspect;
}

/** Maps a box found in a region (region-scaled pixels) back to page pixels. */
export function toPage(box: BBox, region: Region): BBox {
  return { x: region.x + box.x / region.scale, y: region.y + box.y / region.scale, w: box.w / region.scale, h: box.h / region.scale };
}
