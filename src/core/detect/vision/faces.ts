// Face photos with MediaPipe's BlazeFace short-range detector (Apache-2.0). The wasm runtime and the model
// are served from our own origin (/vision/, copied by scripts/copy-assets.mjs) and loaded only when a photo
// or scanned page is processed; the service worker caches them the first time. It runs on the main thread
// (the task library needs a classic worker for its loader, which would need a blob: script), yielding
// between tiles so the page stays responsive.
//
// The short-range model misses small faces (an ID card's little photo), so the page is searched whole and
// again in overlapping tiles at a low threshold; duplicates are merged by non-maximum suppression.
import type { FaceDetector as FaceDetectorType } from '@mediapipe/tasks-vision';
import { config } from '../../../config';
import { context2d, releaseCanvas, type AnyCanvas } from '../../canvas';
import type { BBox } from '../types';
import { findFrame, lumaOf } from './frame';
import { acceptFaces, area, clampBox, expandFace, faceScanPlan, nms, plausibleFace, toPage, type Detection } from './geometry';
import { blockOffOriginFetch } from './guard';
import { cropRegion, toBox, yieldToMain } from './page';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const url = (path: string) => `${base}${path}`;

let detector: Promise<FaceDetectorType> | null = null;

async function getDetector(): Promise<FaceDetectorType> {
  detector ??= (async () => {
    blockOffOriginFetch(); // before the library loads: it reports usage to another site, which we never allow
    const { FaceDetector } = await import('@mediapipe/tasks-vision');
    const f = config.vision.face;
    return FaceDetector.createFromOptions(
      { wasmLoaderPath: url(f.wasmLoaderPath), wasmBinaryPath: url(f.wasmBinaryPath) },
      { baseOptions: { modelAssetPath: url(f.modelPath), delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: f.minConfidence, minSuppressionThreshold: f.nmsOverlap },
    );
  })();
  detector.catch(() => (detector = null));
  return detector;
}

/** Frees the detector (its wasm heap is large). The next page starts a new one. */
export async function disposeFaces(): Promise<void> {
  const d = detector;
  detector = null;
  if (d) (await d.catch(() => null))?.close();
}

export interface FaceOptions {
  signal?: AbortSignal;
  /** Skip tile grids finer than this (long scanned PDFs). */
  maxGrid?: number;
}

/** Raw detections (face boxes in page pixels, with scores) from the whole page and its tiles. */
export async function findFaceBoxes(page: AnyCanvas, opts: FaceOptions = {}): Promise<Detection[]> {
  const det = await getDetector();
  const size = { width: page.width, height: page.height };
  const found: Detection[] = [];
  for (const step of faceScanPlan(size, { maxGrid: opts.maxGrid })) {
    for (const region of step.regions) {
      if (opts.signal?.aborted) return [];
      const crop = cropRegion(page, region);
      try {
        const result = det.detect(crop as unknown as HTMLCanvasElement);
        for (const d of result.detections) {
          if (!d.boundingBox) continue;
          const box = toPage(toBox(d.boundingBox), region);
          if (plausibleFace(box)) found.push({ box, score: d.categories[0]?.score ?? 0 });
        }
      } finally {
        releaseCanvas(crop);
      }
      await yieldToMain();
    }
  }
  return acceptFaces(nms(found));
}

/** The mask for a face: its box grown for hair and chin, or the whole photo frame when it sits in one. */
export function faceMask(page: AnyCanvas, face: BBox): BBox {
  const size = { width: page.width, height: page.height };
  const mask = expandFace(face, size);
  try {
    // Look for a frame in a window around the mask, in page pixels (no scaling: frames are crisp lines).
    const grow = config.vision.face.frame.grow;
    const win = clampBox({ x: mask.x - mask.w * grow.left, y: mask.y - mask.h * grow.up, w: mask.w * (1 + grow.left + grow.right), h: mask.h * (1 + grow.up + grow.down) }, size);
    const x = Math.floor(win.x);
    const y = Math.floor(win.y);
    const w = Math.max(1, Math.ceil(win.w));
    const h = Math.max(1, Math.ceil(win.h));
    const img = context2d(page, { willReadFrequently: true }).getImageData(x, y, w, h);
    const frame = findFrame(lumaOf(img.data, w, h), { x: mask.x - x, y: mask.y - y, w: mask.w, h: mask.h });
    if (!frame) return mask;
    const framed = clampBox({ x: frame.x + x, y: frame.y + y, w: frame.w, h: frame.h }, size);
    // A frame is believable when it is a modest step up from the mask, not a big part of the page.
    if (area(framed) > area(mask) * config.vision.face.frame.maxArea) return mask;
    const x0 = Math.min(mask.x, framed.x);
    const y0 = Math.min(mask.y, framed.y);
    return { x: x0, y: y0, w: Math.max(mask.x + mask.w, framed.x + framed.w) - x0, h: Math.max(mask.y + mask.h, framed.y + framed.h) - y0 };
  } catch {
    return mask;
  }
}

/** Face masks for a page raster. */
export async function detectFaces(page: AnyCanvas, opts: FaceOptions = {}): Promise<{ masks: BBox[]; faces: Detection[] }> {
  const faces = await findFaceBoxes(page, opts);
  return { faces, masks: faces.map((f) => faceMask(page, f.box)) };
}
