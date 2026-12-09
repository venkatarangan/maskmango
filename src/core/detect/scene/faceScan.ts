// Runs YuNet over the tile pyramid of an image and merges the results: raw faces in page pixels, then
// suppression across tiles and scales. Model and pixels are injected (see raster.ts), so this runs in the
// scene worker, on the main thread, and under Node in tests and tuning probes.
import type { BBox } from '../types';
import { iou } from '../vision/geometry';
import type { Model, Raster } from './raster';
import { planTiles, pointToPage, tileToPage, type TileOptions, type TileSpec } from './tiles';
import { decodeYuNet, landmarkProblem, padTo32, yunetInput, type Point, type YuNetFace } from './yunet';

export interface FaceScanOptions extends TileOptions {
  /** Lowest score decoded from the model. */
  minScore: number;
  /** Called after each tile with (done, total). */
  onTile?: (done: number, total: number) => void;
  /** Return true to stop early. */
  aborted?: () => boolean;
  /** Called between tiles so the caller can yield to the event loop. */
  yieldNow?: () => Promise<void>;
}

export interface PageFace extends YuNetFace {
  /** The tile level it was found at (0 = full resolution). */
  level: number;
}

/** Faces (boxes and landmarks in page pixels) of one tile. */
export async function scanTile(raster: Raster, model: Model, tile: TileSpec, minScore: number): Promise<PageFace[]> {
  const px = raster.crop(tile.src, tile.outW, tile.outH);
  const input = yunetInput(px);
  const out = await model.run({ input });
  const w = padTo32(px.width);
  const h = padTo32(px.height);
  return decodeYuNet(out, w, h, minScore)
    // A detection that lies mostly in the grey padding is not on the image.
    .filter((f) => f.box.x + f.box.w / 2 < px.width && f.box.y + f.box.h / 2 < px.height)
    .map((f) => ({
      box: tileToPage(f.box, tile),
      score: f.score,
      landmarks: f.landmarks.map((p) => pointToPage(p, tile)) as [Point, Point, Point, Point, Point],
      level: tile.level,
    }));
}

/** All raw faces over the pyramid, before suppression. */
export async function scanFaces(raster: Raster, model: Model, o: FaceScanOptions): Promise<PageFace[]> {
  const tiles = planTiles({ width: raster.width, height: raster.height }, o);
  const found: PageFace[] = [];
  for (let i = 0; i < tiles.length; i++) {
    if (o.aborted?.()) return [];
    found.push(...(await scanTile(raster, model, tiles[i], o.minScore)));
    o.onTile?.(i + 1, tiles.length);
    if (o.yieldNow && i % 4 === 3) await o.yieldNow();
  }
  return found;
}

export interface MergedFace extends PageFace {
  /** Raw detections merged into this one. */
  votes: number;
  /** Best score the merged detections had at each pyramid level (0 where that level saw nothing). */
  byLevel: number[];
}

const inter = (a: BBox, b: BBox) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};

/**
 * Greedy suppression by score: the best detection keeps its place and swallows those overlapping it by more
 * than `overlap` (intersection over union), or lying mostly inside it. The same face seen in two tiles, or
 * at two scales, gives one box.
 */
export function mergeFaces(faces: PageFace[], overlap = 0.35): MergedFace[] {
  const sorted = [...faces].sort((a, b) => b.score - a.score);
  const kept: MergedFace[] = [];
  for (const f of sorted) {
    const owner = kept.find((k) => {
      const i = inter(k.box, f.box);
      if (!i) return false;
      const small = Math.min(k.box.w * k.box.h, f.box.w * f.box.h);
      return iou(k.box, f.box) > overlap || i / small > 0.7;
    });
    if (owner) {
      owner.votes++;
      owner.byLevel[f.level] = Math.max(owner.byLevel[f.level] ?? 0, f.score);
    } else {
      const byLevel: number[] = [];
      byLevel[f.level] = f.score;
      kept.push({ ...f, votes: 1, byLevel });
    }
  }
  return kept;
}

export interface FaceRules {
  /** Candidates below this score are dropped before any further work. */
  candidateMin: number;
  /** At or above this score a face is accepted as it is (no pattern in the scenes tried reaches it). */
  sure: number;
  /** Canonical face sizes (page pixels, longer side of the box) the candidate is looked at again in. */
  verifySizes: number[];
  /** Middle tier: the candidate scores at least `minScore` and its two best re-looks average at least `top2Mean`. */
  mid: { minScore: number; top2Mean: number };
  /** Low tier: the candidate scores at least `minScore` and even its worst re-look reaches `minOfAll`. */
  low: { minScore: number; minOfAll: number };
  /** Boxes smaller than this (page pixels, shorter side) are ignored. */
  minSide: number;
  /** Candidates that need their re-looks to agree must be at least this big (tiny patches look like faces to anything). */
  minSideDoubtful: number;
}

/** Landmark problems that no real face has (profiles and tilted heads do trigger the others, so those are not used). */
const IMPOSSIBLE = new Set(['degenerate', 'mirrored', 'nose', 'axis']);

/**
 * Accept a candidate from its own score and the scores of its re-looks at canonical sizes. A real face is found
 * again at every size; a clothing pattern, a sign's lettering or a tangle of wires scores well at one size and
 * not at the others. High scores are accepted outright; weaker ones need the re-looks to agree.
 */
export function decideFace(score: number, verify: number[], rules: FaceRules): boolean {
  if (score >= rules.sure) return true;
  if (!verify.length) return false;
  const sorted = [...verify].sort((a, b) => b - a);
  const top2 = ((sorted[0] ?? 0) + (sorted[1] ?? sorted[0] ?? 0)) / 2;
  if (score >= rules.mid.minScore && top2 >= rules.mid.top2Mean) return true;
  return score >= rules.low.minScore && sorted[sorted.length - 1] >= rules.low.minOfAll;
}

/** The candidate looked at again with the face enlarged or reduced to each canonical size: best matching detection per size (score 0 when none). */
export async function reLook(raster: Raster, model: Model, face: BBox, sizes: number[]): Promise<{ scores: number[]; best: PageFace | null }> {
  const long = Math.max(face.w, face.h);
  const scores: number[] = [];
  let best: PageFace | null = null;
  for (const target of sizes) {
    const side = Math.min(2.6 * long, raster.width, raster.height);
    const cx = face.x + face.w / 2;
    const cy = face.y + face.h / 2;
    const src = { x: Math.max(0, Math.min(raster.width - side, cx - side / 2)), y: Math.max(0, Math.min(raster.height - side, cy - side / 2)), w: side, h: side };
    const out = Math.max(32, Math.round((side * target) / long));
    const found = await scanTile(raster, model, { src, outW: out, outH: out, scale: out / side, level: 0 }, 0.2);
    let top = 0;
    for (const g of found) {
      if (iou(g.box, face) > 0.3 && g.score > top) {
        top = g.score;
        if (!best || g.score > best.score) best = g;
      }
    }
    scores.push(top);
  }
  return { scores, best };
}

export interface FoundFace {
  box: BBox;
  score: number;
  landmarks: [Point, Point, Point, Point, Point];
}

export interface FindFacesOptions extends FaceScanOptions {
  rules: FaceRules;
}

/**
 * Faces in an image: scan the pyramid, merge, re-look at the doubtful ones, keep those that agree, merge again.
 * Boxes are page pixels.
 */
export async function findFaces(raster: Raster, model: Model, o: FindFacesOptions): Promise<FoundFace[]> {
  const merged = mergeFaces(await scanFaces(raster, model, o)).filter((f) => f.score >= o.rules.candidateMin && Math.min(f.box.w, f.box.h) >= o.rules.minSide);
  const kept: FoundFace[] = [];
  for (const f of merged) {
    if (o.aborted?.()) return [];
    if (f.score >= o.rules.sure) {
      kept.push({ box: f.box, score: f.score, landmarks: f.landmarks });
    } else if (Math.min(f.box.w, f.box.h) < o.rules.minSideDoubtful) {
      continue;
    } else if (IMPOSSIBLE.has(landmarkProblem(f) ?? '')) {
      continue;
    } else {
      const { scores, best } = await reLook(raster, model, f.box, o.rules.verifySizes);
      if (decideFace(f.score, scores, o.rules)) {
        const b = best && best.score >= f.score * 0.8 ? best : f;
        kept.push({ box: b.box, score: Math.max(f.score, best?.score ?? 0), landmarks: b.landmarks });
      }
      if (o.yieldNow) await o.yieldNow();
    }
  }
  return mergeFaces(kept.map((k) => ({ ...k, level: 0 }))).map(({ box, score, landmarks }) => ({ box, score, landmarks }));
}
