// OCR with Tesseract.js, fully self-hosted: worker script, WASM core and English data are served from
// our own origin (copied into /ocr by scripts/copy-assets.mjs) and cached by the service worker, so it
// works offline and under the strict CSP. Tesseract runs in its own Web Worker; the page stays responsive.
import { createWorker, OEM, type Worker as TesseractWorker } from 'tesseract.js';
import { simd, relaxedSimd } from 'wasm-feature-detect';
import { config } from '../../config';
import { canvasToBlob, context2d, createCanvas, releaseCanvas, type AnyCanvas } from '../canvas';
import { CancelledError } from '../load/errors';
import type { RawWord } from '../load/geometry';
import { binariseRgba } from './binarise';
import { languageFile, languageString, sanitizeLanguages } from './languages';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export const OCR_PATHS = {
  workerPath: `${base}/ocr/worker.min.js`,
  corePath: `${base}/ocr/core`,
  langPath: `${base}/ocr/lang`,
} as const;

/** Which core file tesseract.js will load in this browser (same order as its own choice, LSTM-only builds). */
export async function coreFileName(): Promise<string> {
  if (await relaxedSimd()) return 'tesseract-core-relaxedsimd-lstm.wasm.js';
  if (await simd()) return 'tesseract-core-simd-lstm.wasm.js';
  return 'tesseract-core-lstm.wasm.js';
}

/**
 * Fetches the OCR files this browser will need so the service worker caches them (the other core
 * variants are never downloaded). Called once the app is idle; failures are harmless.
 */
export async function warmOcrCache(): Promise<void> {
  try {
    // On the very first visit the service worker is still installing: wait until it controls this page,
    // or the downloads below would bypass its cache.
    if ('serviceWorker' in navigator) {
      const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
      await Promise.race([navigator.serviceWorker.ready, wait(20_000)]);
      if (!navigator.serviceWorker.controller) {
        await Promise.race([new Promise<void>((r) => navigator.serviceWorker.addEventListener('controllerchange', () => r(), { once: true })), wait(5_000)]);
      }
    }
    const files = [`${OCR_PATHS.corePath}/${await coreFileName()}`, `${OCR_PATHS.langPath}/${languageFile(config.ocr.languages[0])}`, OCR_PATHS.workerPath];
    await Promise.all(files.map((u) => fetch(u).then((r) => r.arrayBuffer())));
  } catch {
    /* offline or no service worker: OCR will fetch on first use */
  }
}

let worker: Promise<TesseractWorker> | null = null;
let extraLanguages: string[] = []; // chosen in Settings, besides English
let busy = 0; // recognitions in flight
let onProgress: ((fraction: number) => void) | null = null;

/**
 * Sets the extra document languages (Settings). English is always read. A change takes effect from the
 * next file: the running worker is released so the next one loads the new set.
 */
export async function setOcrLanguages(codes: readonly string[]): Promise<void> {
  const next = sanitizeLanguages(codes);
  if (next.join() === extraLanguages.join()) return;
  extraLanguages = next;
  await disposeOcr();
}

export const ocrLanguages = (): string => languageString(extraLanguages);

function makeWorker(logger: (m: { status: string; progress: number }) => void): Promise<TesseractWorker> {
  return createWorker(ocrLanguages(), OEM.LSTM_ONLY, {
    ...OCR_PATHS,
    workerBlobURL: false, // start the worker straight from our own file, not from a blob: URL
    cacheMethod: 'none', // the service worker already caches the data; no copy in IndexedDB
    logger,
  });
}

function getWorker(): Promise<TesseractWorker> {
  worker ??= makeWorker((m) => {
    if (m.status === 'recognizing text') onProgress?.(m.progress);
  }).catch((err) => {
    worker = null;
    throw err;
  });
  return worker;
}

export interface OcrPrepared {
  blob: Blob;
  /** OCR pixels per full-resolution pixel. */
  scale: number;
}

/** Scale factor for OCR: reduce very large images, enlarge tiny ones (spec A3). */
export function ocrScale(width: number, height: number): number {
  const long = Math.max(width, height);
  const o = config.ocr;
  if (long > o.downscaleAbove) return o.downscaleTo / long;
  if (long < o.upscaleBelow) return o.upscaleFactor;
  return 1;
}

export interface PrepareOptions {
  /** OCR pixels per source pixel; default is `ocrScale` (reduce big images, enlarge tiny ones). */
  scale?: number;
  /** Turn the page into pure black and white (Otsu threshold). */
  binarise?: boolean;
}

/** Grayscale copy at OCR size, encoded as PNG (what Tesseract reads fastest). */
export async function prepareForOcr(source: AnyCanvas, options: PrepareOptions = {}): Promise<OcrPrepared> {
  const scale = options.scale ?? ocrScale(source.width, source.height);
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const canvas = createCanvas(w, h);
  const ctx = context2d(canvas, { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  if (options.binarise) binariseRgba(img.data);
  else {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      d[i] = d[i + 1] = d[i + 2] = y;
    }
  }
  ctx.putImageData(img, 0, 0);
  const blob = await canvasToBlob(canvas, 'image/png');
  releaseCanvas(canvas);
  return { blob, scale };
}

type RecognizeData = Awaited<ReturnType<TesseractWorker['recognize']>>['data'];

/** Words of a Tesseract result as boxes in source pixels (`scale` OCR pixels per source pixel). */
function wordsOf(data: RecognizeData, scale: number): RawWord[] {
  const out: RawWord[] = [];
  let line = 0;
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const l of para.lines) {
        for (const word of l.words) {
          const text = word.text.trim();
          if (!text) continue;
          const { x0, y0, x1, y1 } = word.bbox;
          out.push({ text, conf: word.confidence, line, bbox: { x: x0 / scale, y: y0 / scale, w: (x1 - x0) / scale, h: (y1 - y0) / scale } });
        }
        line++;
      }
    }
  }
  return out;
}

/** Recognise text on a full-resolution canvas; boxes come back in that canvas's pixel coordinates. */
export async function recognize(source: AnyCanvas, progress?: (fraction: number) => void): Promise<RawWord[]> {
  const { blob, scale } = await prepareForOcr(source);
  busy++;
  armIdleDispose();
  try {
    const w = await getWorker();
    onProgress = progress ?? null;
    const { data } = await w.recognize(blob, {}, { blocks: true });
    return wordsOf(data, scale);
  } finally {
    onProgress = null;
    busy--;
  }
}

export interface IndependentOptions {
  /** Enlarge each page by this factor first (capped by `maxLongEdge`). */
  upscale: number;
  binarise: boolean;
  maxLongEdge: number;
}

/**
 * Reads pages with a worker of its own that exists only for this call: nothing is shared with the
 * main OCR worker (no leftover state, no leftover image), and the pages are preprocessed differently
 * (enlarged, black and white) for higher sensitivity. Used by Double-check. Aborting stops the worker.
 */
export async function recognizeIndependent(
  pages: AnyCanvas[],
  options: IndependentOptions,
  progress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<RawWord[][]> {
  const w = await makeWorker(() => {});
  const stop = () => void w.terminate().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const out: RawWord[][] = [];
    for (let i = 0; i < pages.length; i++) {
      if (signal?.aborted) throw new CancelledError();
      progress?.(i, pages.length);
      const page = pages[i];
      const long = Math.max(page.width, page.height);
      const scale = Math.min(options.upscale, options.maxLongEdge / long);
      const { blob, scale: used } = await prepareForOcr(page, { scale, binarise: options.binarise });
      try {
        const { data } = await w.recognize(blob, {}, { blocks: true });
        out.push(wordsOf(data, used));
      } catch (err) {
        if (signal?.aborted) throw new CancelledError();
        throw err;
      }
    }
    progress?.(pages.length, pages.length);
    return out;
  } finally {
    signal?.removeEventListener('abort', stop);
    await w.terminate().catch(() => {});
  }
}

/** OCR over parts of a canvas (pictures placed on a digital PDF page); boxes come back in the whole canvas's coordinates. */
export async function recognizeRegions(source: AnyCanvas, regions: { x: number; y: number; w: number; h: number }[], progress?: (fraction: number) => void): Promise<RawWord[]> {
  const out: RawWord[] = [];
  const pad = 4;
  for (let i = 0; i < regions.length; i++) {
    const x = Math.max(0, Math.floor(regions[i].x - pad));
    const y = Math.max(0, Math.floor(regions[i].y - pad));
    const w = Math.min(source.width, Math.ceil(regions[i].x + regions[i].w + pad)) - x;
    const h = Math.min(source.height, Math.ceil(regions[i].y + regions[i].h + pad)) - y;
    if (w < 8 || h < 8) continue;
    const crop = createCanvas(w, h);
    context2d(crop).drawImage(source, x, y, w, h, 0, 0, w, h);
    try {
      const words = await recognize(crop, (f) => progress?.((i + f) / regions.length));
      for (const word of words) out.push({ ...word, line: undefined, bbox: { ...word.bbox, x: word.bbox.x + x, y: word.bbox.y + y } });
    } finally {
      releaseCanvas(crop);
    }
  }
  return out;
}

/** Stops the OCR worker and frees its memory (the last image stays in the WASM heap until then). */
export async function disposeOcr(): Promise<void> {
  if (busy > 0) return; // something is being read right now: leave it alone
  const p = worker;
  worker = null;
  if (p) await (await p.catch(() => null))?.terminate();
}

let idleTimer: ReturnType<typeof setTimeout> | undefined;
let armed = false;

/**
 * Frees the OCR worker when the page has been hidden for a while and nothing is being read, so a
 * backgrounded tab does not keep the last page image in memory. It starts again on the next file.
 */
function armIdleDispose(): void {
  if (armed || typeof document === 'undefined') return;
  armed = true;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(idleTimer);
    if (document.visibilityState !== 'hidden') return;
    idleTimer = setTimeout(() => {
      if (busy === 0 && document.visibilityState === 'hidden') void disposeOcr();
    }, config.ocr.disposeWhenHiddenMs);
  });
}
