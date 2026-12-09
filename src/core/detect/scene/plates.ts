// Licence plate detector (tinylens/license-plate-detector-small, D-FINE nano fine-tuned on Open Images, Apache-2.0)
// on onnxruntime-web. The model squashes any picture to 640 x 640 RGB in [0, 1] and returns 300 queries:
// `scores` (1, 300, 1) as probabilities and `boxes` (1, 300, 4) as centre x, centre y, width, height relative
// to the picture. It only says where plates are. Pure functions plus the tile loop (model and pixels injected).
import type { BBox } from '../types';
import { iou } from '../vision/geometry';
import type { Model, Pixels, Raster, TensorData } from './raster';
import { planTiles, tileToPage, type TileOptions, type TileSpec } from './tiles';

export const PLATE_INPUT = 640;

export interface Plate {
  box: BBox;
  score: number;
  level: number;
}

/** Planar RGB, 0..1, from pixels already resampled to PLATE_INPUT x PLATE_INPUT. */
export function plateInput(px: Pixels): TensorData {
  const n = px.width * px.height;
  const data = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    data[i] = px.data[i * 4] / 255;
    data[n + i] = px.data[i * 4 + 1] / 255;
    data[2 * n + i] = px.data[i * 4 + 2] / 255;
  }
  return { data, dims: [1, 3, px.height, px.width] };
}

/** Boxes above `minScore`, as boxes relative to the picture (0..1). */
export function decodePlates(out: Record<string, TensorData>, minScore: number): { box: BBox; score: number }[] {
  const scores = out.scores?.data;
  const boxes = out.boxes?.data;
  if (!scores || !boxes) throw new Error('Unexpected plate model outputs');
  const found: { box: BBox; score: number }[] = [];
  for (let q = 0; q < scores.length; q++) {
    if (scores[q] < minScore) continue;
    const [cx, cy, w, h] = [boxes[q * 4], boxes[q * 4 + 1], boxes[q * 4 + 2], boxes[q * 4 + 3]];
    found.push({ box: { x: cx - w / 2, y: cy - h / 2, w, h }, score: scores[q] });
  }
  return found;
}

export interface PlateScanOptions extends TileOptions {
  minScore: number;
  onTile?: (done: number, total: number) => void;
  aborted?: () => boolean;
  yieldNow?: () => Promise<void>;
}

export async function scanPlateTile(raster: Raster, model: Model, tile: TileSpec, minScore: number): Promise<Plate[]> {
  const px = raster.crop(tile.src, PLATE_INPUT, PLATE_INPUT);
  const out = await model.run({ pixel_values: plateInput(px) });
  return decodePlates(out, minScore).map((d) => ({
    // relative to the squashed window -> window pixels -> page pixels
    box: tileToPage({ x: d.box.x * tile.outW, y: d.box.y * tile.outH, w: d.box.w * tile.outW, h: d.box.h * tile.outH }, tile),
    score: d.score,
    level: tile.level,
  }));
}

export async function scanPlates(raster: Raster, model: Model, o: PlateScanOptions): Promise<Plate[]> {
  const tiles = planTiles({ width: raster.width, height: raster.height }, o);
  const found: Plate[] = [];
  for (let i = 0; i < tiles.length; i++) {
    if (o.aborted?.()) return [];
    found.push(...(await scanPlateTile(raster, model, tiles[i], o.minScore)));
    o.onTile?.(i + 1, tiles.length);
    if (o.yieldNow && i % 2 === 1) await o.yieldNow();
  }
  return found;
}

export interface MergedPlate extends Plate {
  votes: number;
}

/** Same plate in neighbouring tiles and scales: keep the best box, count the rest as votes. */
export function mergePlates(plates: Plate[], overlap = 0.3): MergedPlate[] {
  const sorted = [...plates].sort((a, b) => b.score - a.score);
  const kept: MergedPlate[] = [];
  for (const p of sorted) {
    const owner = kept.find((k) => iou(k.box, p.box) > overlap);
    if (owner) owner.votes++;
    else kept.push({ ...p, votes: 1 });
  }
  return kept;
}

/** A plate is wider than it is tall (two-line plates and cut-off ones aside) and not a sliver or most of the picture. */
export function plausiblePlate(b: BBox, page: { width: number; height: number }): boolean {
  if (b.w <= 0 || b.h <= 0) return false;
  const r = b.w / b.h;
  if (r < 0.7 || r > 8) return false;
  return b.w * b.h < page.width * page.height * 0.1;
}

/** The plate box grown a little (mask margin), kept on the page. */
export function padPlate(b: BBox, page: { width: number; height: number }, ratio = 0.12): BBox {
  const px = b.w * ratio;
  const py = b.h * ratio;
  const x0 = Math.max(0, b.x - px);
  const y0 = Math.max(0, b.y - py);
  const x1 = Math.min(page.width, b.x + b.w + px);
  const y1 = Math.min(page.height, b.y + b.h + py);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
