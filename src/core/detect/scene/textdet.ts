// Text-region detection with PP-OCR's DBNet detector (PaddleOCR, Apache-2.0; ONNX conversion from RapidOCR) on
// onnxruntime-web. The network returns a probability map; regions are the connected blobs above a threshold,
// each fitted with a rotated rectangle and grown ("unclipped") because the map covers only the text core.
// Pure functions plus the tile loop (model and pixels injected, see raster.ts).
import type { BBox } from '../types';
import { minAreaRect, rectBounds, unclip, mapRect, type Pt, type RotRect } from './geometry';
import type { Model, Pixels, Raster, TensorData } from './raster';
import { padTo32 } from './yunet';

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** The detector's input: BGR channel order as the PaddleOCR / RapidOCR pipelines feed it, ImageNet normalisation, padded to a multiple of 32. */
export function textDetInput(px: Pixels): TensorData {
  const w = padTo32(px.width);
  const h = padTo32(px.height);
  const plane = w * h;
  const data = new Float32Array(3 * plane);
  // Padding is black after normalisation of a zero pixel.
  for (let c = 0; c < 3; c++) data.fill((0 - MEAN[c]) / STD[c], c * plane, (c + 1) * plane);
  for (let y = 0; y < px.height; y++) {
    for (let x = 0; x < px.width; x++) {
      const s = (y * px.width + x) * 4;
      const d = y * w + x;
      data[d] = (px.data[s + 2] / 255 - MEAN[0]) / STD[0];
      data[plane + d] = (px.data[s + 1] / 255 - MEAN[1]) / STD[1];
      data[2 * plane + d] = (px.data[s] / 255 - MEAN[2]) / STD[2];
    }
  }
  return { data, dims: [1, 3, h, w] };
}

export interface DbOptions {
  /** Probability above which a pixel is text. */
  threshold: number;
  /** A region's mean probability must reach this. */
  boxScore: number;
  /** Rectangle growth, see `unclip`. */
  unclipRatio: number;
  /** Regions whose shorter side is below this many map pixels are noise. */
  minSide: number;
}

export const DEFAULT_DB: DbOptions = { threshold: 0.3, boxScore: 0.55, unclipRatio: 1.6, minSide: 3 };

export interface TextRegion {
  rect: RotRect;
  score: number;
}

/**
 * Regions from a probability map (`w` x `h`, row-major). Connected components (8-neighbour) of pixels above
 * the threshold, each fitted with a minimum-area rectangle and unclipped. Coordinates are map pixels.
 */
export function dbRegions(prob: ArrayLike<number>, w: number, h: number, o: DbOptions = DEFAULT_DB): TextRegion[] {
  const seen = new Uint8Array(w * h);
  const regions: TextRegion[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || prob[start] <= o.threshold) continue;
    // Flood fill the blob.
    const pts: Pt[] = [];
    let sum = 0;
    let n = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      sum += prob[p];
      n++;
      let edge = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
            edge = true;
            continue;
          }
          const q = ny * w + nx;
          if (prob[q] <= o.threshold) {
            edge = true;
            continue;
          }
          if (seen[q]) continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
      // Only pixels on the blob's outline can be hull corners.
      if (edge) pts.push({ x, y }, { x: x + 1, y }, { x, y: y + 1 }, { x: x + 1, y: y + 1 });
    }
    if (n < 4) continue;
    const score = sum / n;
    if (score < o.boxScore) continue;
    const core = minAreaRect(pts);
    if (Math.min(core.w, core.h) < o.minSide) continue;
    regions.push({ rect: unclip(core, o.unclipRatio), score });
  }
  return regions;
}

export interface TextDetOptions {
  /** Window edge in page pixels (the tile fed to the network, at scale 1). */
  tile: number;
  overlap: number;
  /** Output pixels per page pixel for the windows (1 = native; below 1 reduces; above 1 enlarges). */
  scale: number;
  db: DbOptions;
  onTile?: (done: number, total: number) => void;
  aborted?: () => boolean;
  yieldNow?: () => Promise<void>;
}

/** Windows over the page for text detection, in page pixels (the tile edge is `tile / scale` on the page). */
export function textDetWindows(size: { width: number; height: number }, o: Pick<TextDetOptions, 'tile' | 'overlap' | 'scale'>): BBox[] {
  const win = o.tile / o.scale;
  const starts = (len: number) => {
    if (len <= win * 1.1) return [0];
    const stride = win * (1 - o.overlap);
    const s: number[] = [];
    for (let p = 0; p + win < len; p += stride) s.push(p);
    s.push(len - win);
    return s;
  };
  const out: BBox[] = [];
  for (const y of starts(size.height)) {
    for (const x of starts(size.width)) out.push({ x, y, w: Math.min(win, size.width - x), h: Math.min(win, size.height - y) });
  }
  return out;
}

/** Text regions of one window, as rotated rectangles in page pixels. */
export async function detectTextInWindow(raster: Raster, model: Model, win: BBox, scale: number, db: DbOptions): Promise<TextRegion[]> {
  const outW = Math.max(32, Math.round(win.w * scale));
  const outH = Math.max(32, Math.round(win.h * scale));
  const px = raster.crop(win, outW, outH);
  const input = textDetInput(px);
  const out = await model.run({ x: input });
  const map = Object.values(out)[0];
  const [, , mh, mw] = map.dims.length === 4 ? map.dims : [1, 1, input.dims[2], input.dims[3]];
  return dbRegions(map.data, mw, mh, db).map((r) => ({ score: r.score, rect: mapRect(r.rect, 1 / scale, win.x, win.y) }));
}

export async function detectText(raster: Raster, model: Model, o: TextDetOptions): Promise<TextRegion[]> {
  const wins = textDetWindows({ width: raster.width, height: raster.height }, o);
  const found: TextRegion[] = [];
  for (let i = 0; i < wins.length; i++) {
    if (o.aborted?.()) return [];
    found.push(...(await detectTextInWindow(raster, model, wins[i], o.scale, o.db)));
    o.onTile?.(i + 1, wins.length);
    if (o.yieldNow) await o.yieldNow();
  }
  return found;
}

const area = (b: BBox) => Math.max(0, b.w) * Math.max(0, b.h);
function overlapArea(a: BBox, b: BBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The same line seen in two overlapping windows (or scales) is one region: the higher-scoring one stays when the
 * bounding boxes overlap by more than `overlap` of the smaller one. Rotated boxes of different lines can touch
 * their neighbours' bounding boxes, so the test is on the smaller box and kept high.
 */
export function dedupeRegions(regions: TextRegion[], overlap = 0.6): TextRegion[] {
  const sorted = [...regions].sort((a, b) => b.score - a.score);
  const kept: { r: TextRegion; b: BBox }[] = [];
  for (const r of sorted) {
    const b = rectBounds(r.rect);
    const dup = kept.some((k) => overlapArea(k.b, b) / Math.max(1, Math.min(area(k.b), area(b))) > overlap && Math.abs(k.r.rect.h - r.rect.h) / Math.max(k.r.rect.h, r.rect.h) < 0.6);
    if (!dup) kept.push({ r, b });
  }
  return kept.map((k) => k.r);
}
