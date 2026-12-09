// The scene engine: faces, plates and small text over one page raster, with models loaded on first use. It runs
// inside the scene worker (scene.worker.ts), or on the main thread where workers or OffscreenCanvas are missing.
import { config } from '../../../config';
import type { BBox } from '../types';
import { findFaces, type FoundFace } from './faceScan';
import { dedupeRegions, detectText, type TextRegion } from './textdet';
import { mergePlates, padPlate, plausiblePlate, scanPlates } from './plates';
import type { Model, Raster } from './raster';
import { prepareCrop, cropBoxToPage, type CropOptions, DEFAULT_CROP } from './textcrop';
import { lineWords, readingScore, recDictionary, recogniseLine, type RecLine } from './textrec';
import { rectBounds } from './geometry';
import { loadModel } from './ort';

export interface SceneWord {
  text: string;
  /** Recognition confidence 0..100. */
  conf: number;
  bbox: BBox;
  /** Region number: words of one line share it. */
  line: number;
  /** The whole detected line (page pixels), a little wider than the words the recogniser managed to place. */
  lineBox?: BBox;
}

export interface SceneProgress {
  stage: 'faces' | 'plates' | 'text-find' | 'text-read';
  /** 0..1 within the stage. */
  fraction: number;
}

type Loaded = Model & { release(): Promise<void> };

export class SceneEngine {
  private models = new Map<string, Promise<Loaded>>();
  private dict: Promise<string[]> | null = null;

  constructor(private readonly onProgress?: (p: SceneProgress) => void, private readonly aborted?: () => boolean) {}

  private model(path: string): Promise<Loaded> {
    let m = this.models.get(path);
    if (!m) {
      m = loadModel(path);
      m.catch(() => this.models.delete(path));
      this.models.set(path, m);
    }
    return m;
  }

  private yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

  async faces(raster: Raster): Promise<FoundFace[]> {
    const f = config.vision.scene.face;
    const model = await this.model(config.vision.scene.models.face);
    return findFaces(raster, model, {
      tile: f.tile,
      overlap: f.overlap,
      enlargeBelow: f.enlargeBelow,
      minScore: f.minScore,
      rules: f.rules,
      onTile: (d, t) => this.onProgress?.({ stage: 'faces', fraction: d / t }),
      aborted: this.aborted,
      yieldNow: this.yieldNow,
    });
  }

  /** Plate masks (boxes grown a little) in page pixels. */
  async plates(raster: Raster): Promise<BBox[]> {
    const p = config.vision.scene.plate;
    const model = await this.model(config.vision.scene.models.plate);
    const long = Math.max(raster.width, raster.height);
    const found = await scanPlates(raster, model, {
      tile: p.tile,
      overlap: p.overlap,
      minScore: 0.2,
      startScale: long > p.bigPhotoEdge ? 0.5 : 1,
      onTile: (d, t) => this.onProgress?.({ stage: 'plates', fraction: d / t }),
      aborted: this.aborted,
      yieldNow: this.yieldNow,
    });
    const page = { width: raster.width, height: raster.height };
    return mergePlates(found)
      .filter((d) => d.score >= p.minScore && plausiblePlate(d.box, page))
      .map((d) => padPlate(d.box, page, p.padding));
  }

  /** Words read from small text regions found on the page (page pixels), skipping regions the page OCR already covers. */
  async text(raster: Raster, covered: BBox[]): Promise<SceneWord[]> {
    const t = config.vision.scene.text;
    const det = await this.model(config.vision.scene.models.textDet);
    const found = await detectText(raster, det, {
      tile: t.tile,
      overlap: t.overlap,
      scale: t.scale,
      db: t.db,
      onTile: (d, n) => this.onProgress?.({ stage: 'text-find', fraction: d / n }),
      aborted: this.aborted,
      yieldNow: this.yieldNow,
    });
    if (this.aborted?.()) return [];
    const regions = pickRegions(dedupeRegions(found), covered, t);
    const rec = await this.model(config.vision.scene.models.textRec);
    this.dict ??= fetch(`${(import.meta.env.BASE_URL ?? '/').replace(/\/$/, '')}${config.vision.scene.models.textDict}`).then((r) => r.text()).then(recDictionary);
    const dict = await this.dict;
    const out: SceneWord[] = [];
    for (let i = 0; i < regions.length; i++) {
      if (this.aborted?.()) return [];
      out.push(...(await readRegion(raster, rec, dict, regions[i].rect, i)));
      this.onProgress?.({ stage: 'text-read', fraction: (i + 1) / regions.length });
      if (i % 8 === 7) await this.yieldNow();
    }
    return out;
  }

  async release(): Promise<void> {
    const all = [...this.models.values()];
    this.models.clear();
    this.dict = null;
    for (const m of all) await (await m.catch(() => null))?.release().catch(() => {});
  }
}

const areaOf = (b: BBox) => b.w * b.h;
function coveredShare(box: BBox, words: BBox[]): number {
  let best = 0;
  for (const w of words) {
    const iw = Math.min(box.x + box.w, w.x + w.w) - Math.max(box.x, w.x);
    const ih = Math.min(box.y + box.h, w.y + w.h) - Math.max(box.y, w.y);
    if (iw > 0 && ih > 0) best = Math.max(best, (iw * ih) / areaOf(box));
  }
  return best;
}

/** Which detected regions are worth reading: legible size, not already read by the page OCR, best-scoring first, capped. */
export function pickRegions(regions: TextRegion[], covered: BBox[], t: { maxRegions: number; minHeight: number; maxHeight: number; skipCovered: number }): TextRegion[] {
  return regions
    .filter((r) => r.rect.h >= t.minHeight && r.rect.h <= t.maxHeight && r.rect.w >= r.rect.h * 0.8)
    .filter((r) => coveredShare(rectBounds(r.rect), covered) < t.skipCovered)
    .sort((a, b) => b.score - a.score)
    .slice(0, t.maxRegions);
}

/** Crop variants tried for each region: tight with contrast stretched, and loose and untouched. The better reading wins. */
const VARIANTS: { crop: CropOptions; stretch: boolean }[] = [
  { crop: { ...DEFAULT_CROP, pad: 0.05 }, stretch: true },
  { crop: { ...DEFAULT_CROP, pad: 0.25 }, stretch: false },
];

async function readRegion(raster: Raster, rec: Model, dict: string[], rect: import('./geometry').RotRect, line: number): Promise<SceneWord[]> {
  let best: { line: RecLine; crop: NonNullable<ReturnType<typeof prepareCrop>> } | null = null;
  for (const v of VARIANTS) {
    const crop = prepareCrop(raster, rect, v.crop, v.stretch);
    if (!crop) continue;
    const read = await recogniseLine(rec, dict, crop.pixels);
    if (!best || readingScore(read) > readingScore(best.line)) best = { line: read, crop };
  }
  if (!best || !best.line.text.trim()) return [];
  const { crop } = best;
  const lineBox = rectBounds(rect);
  return lineWords(best.line, crop.pixels.width, crop.pixels.height).map((w) => ({ text: w.text, conf: Math.round(w.conf * 100), bbox: cropBoxToPage(crop, w.box), line, lineBox }));
}
