// OCR with Tesseract.js, fully self-hosted: worker script, WASM core and English data are served from
// our own origin (copied into /ocr by scripts/copy-assets.mjs) and cached by the service worker, so it
// works offline and under the strict CSP. Tesseract runs in its own Web Worker; the page stays responsive.
import { createWorker, OEM, type Worker as TesseractWorker } from 'tesseract.js';
import { simd, relaxedSimd } from 'wasm-feature-detect';
import { config } from '../../config';
import { canvasToBlob, context2d, createCanvas, releaseCanvas, type AnyCanvas } from '../canvas';
import { CancelledError } from '../load/errors';
import type { RawWord } from '../load/geometry';
import type { BBox } from '../detect/types';
import { binariseRgba } from './binarise';
import { enhanceForOcr, normaliseContrast } from './enhance';
import { estimateSkew, levelling, quarterTurn, sidewaysScore, type Levelling } from './deskew';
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

let worker: Promise<TesseractWorker> | null = null; // English only: always read first
let langWorker: Promise<TesseractWorker> | null = null; // English plus the chosen languages, a second pass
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

function makeWorker(logger: (m: { status: string; progress: number }) => void, languages: string = ocrLanguages()): Promise<TesseractWorker> {
  return createWorker(languages, OEM.LSTM_ONLY, {
    ...OCR_PATHS,
    workerBlobURL: false, // start the worker straight from our own file, not from a blob: URL
    cacheMethod: 'none', // the service worker already caches the data; no copy in IndexedDB
    logger,
  });
}

/**
 * The English-only worker. English is always read alone first: a combined English + Hindi model reads Latin text
 * worse than English alone (a PAN card lost its name and number that way), so the combined model is a SECOND pass
 * whose words are added to the first (see recognizePage), never a replacement for it.
 */
function getWorker(): Promise<TesseractWorker> {
  worker ??= makeWorker(
    (m) => {
      if (m.status === 'recognizing text') onProgress?.(m.progress);
    },
    config.ocr.languages.join('+'),
  ).catch((err) => {
    worker = null;
    throw err;
  });
  return worker;
}

function getLangWorker(): Promise<TesseractWorker> {
  langWorker ??= makeWorker((m) => {
    if (m.status === 'recognizing text') onProgress?.(m.progress);
  }).catch((err) => {
    langWorker = null;
    throw err;
  });
  return langWorker;
}

export interface OcrPrepared {
  blob: Blob;
  /** OCR pixels per full-resolution pixel. */
  scale: number;
  /** Set when the OCR copy was turned level: maps boxes on it back to the unturned copy (in OCR pixels of that copy). */
  level?: Levelling;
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
  /** Grey, stretched levels and sharpened edges (small soft pictures; see ocr/enhance.ts). */
  enhance?: boolean;
  /** Grey with locally equalised contrast (shadows, faint or washed-out print; see ocr/enhance.ts). */
  contrast?: boolean;
  /** Degrees the text slopes down to the right (see ocr/deskew.ts): the OCR copy is turned level by this much. */
  angle?: number;
}

/** Mean grey level along the four edges of RGBA pixels: what the corners of a turned copy are filled with. */
function edgeGrey(d: Uint8ClampedArray, w: number, h: number): number {
  let sum = 0;
  let n = 0;
  const at = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    sum += (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    n++;
  };
  for (let x = 0; x < w; x++) {
    at(x, 0);
    at(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    at(0, y);
    at(w - 1, y);
  }
  return n ? Math.round(sum / n) : 255;
}

/** Grayscale copy at OCR size, encoded as PNG (what Tesseract reads fastest). */
export async function prepareForOcr(source: AnyCanvas, options: PrepareOptions = {}): Promise<OcrPrepared> {
  const scale = options.scale ?? ocrScale(source.width, source.height);
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  let level: Levelling | undefined;
  let canvas: AnyCanvas;
  let ctx: ReturnType<typeof context2d>;
  if (options.angle) {
    // Turned level in one resampling step (scaling and turning together keep small print as sharp as it can be). The
    // page's own edge colour fills the corners, so no black wedge looks like a border to OCR.
    level = levelling(w, h, options.angle);
    canvas = createCanvas(level.width, level.height);
    ctx = context2d(canvas, { willReadFrequently: true });
    const fill = pageEdgeGrey(source);
    ctx.fillStyle = `rgb(${fill},${fill},${fill})`;
    ctx.fillRect(0, 0, level.width, level.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(level.width / 2, level.height / 2);
    ctx.rotate((-options.angle * Math.PI) / 180);
    ctx.drawImage(source, -w / 2, -h / 2, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    canvas = createCanvas(w, h);
    ctx = context2d(canvas, { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
  }
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (options.binarise) binariseRgba(img.data);
  else if (options.contrast) normaliseContrast(img.data, canvas.width, canvas.height);
  else if (options.enhance) enhanceForOcr(img.data, canvas.width, canvas.height);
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
  return { blob, scale, level };
}

/** Mean grey along the edges of a picture, judged on a small copy. */
function pageEdgeGrey(source: AnyCanvas): number {
  const k = Math.min(1, 160 / Math.max(source.width, source.height));
  const w = Math.max(2, Math.round(source.width * k));
  const h = Math.max(2, Math.round(source.height * k));
  const small = createCanvas(w, h);
  try {
    const c = context2d(small, { willReadFrequently: true });
    c.drawImage(source, 0, 0, w, h);
    return edgeGrey(c.getImageData(0, 0, w, h).data, w, h);
  } finally {
    releaseCanvas(small);
  }
}

/** The angle the text of a picture slopes by (degrees, down to the right), judged on a reduced copy. 0 for a level page. */
export async function skewOf(source: AnyCanvas): Promise<number> {
  if (!config.ocr.deskew) return 0;
  return estimateSkew(greyThumb(source)).angle;
}

type RecognizeData = Awaited<ReturnType<TesseractWorker['recognize']>>['data'];

/** Words of a Tesseract result as boxes in source pixels (`scale` OCR pixels per source pixel; `level` when the copy was turned). */
function wordsOf(data: RecognizeData, scale: number, level?: Levelling): RawWord[] {
  const out: RawWord[] = [];
  let line = 0;
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const l of para.lines) {
        for (const word of l.words) {
          const text = word.text.trim();
          if (!text) continue;
          const { x0, y0, x1, y1 } = word.bbox;
          const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
          const b = level ? level.back(box) : box;
          out.push({ text, conf: word.confidence, line, bbox: { x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale } });
        }
        line++;
      }
    }
  }
  return out;
}

export interface PassOptions extends PrepareOptions {
  /** Read with the English + chosen languages model instead of English alone. */
  languages?: boolean;
}

export async function recognizePass(source: AnyCanvas, options: PassOptions, progress?: (fraction: number) => void): Promise<RawWord[]> {
  const { blob, scale, level } = await prepareForOcr(source, options);
  busy++;
  armIdleDispose();
  try {
    const w = await (options.languages ? getLangWorker() : getWorker());
    onProgress = progress ?? null;
    const { data } = await w.recognize(blob, {}, { blocks: true });
    return wordsOf(data, scale, level);
  } finally {
    onProgress = null;
    busy--;
  }
}

/** Grey pixels of a copy reduced to at most `longEdge` (for the cheap page measures: skew, sideways print). */
function greyThumb(source: AnyCanvas, longEdge = 900): { data: Uint8Array; width: number; height: number } {
  const k = Math.min(1, longEdge / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * k));
  const h = Math.max(1, Math.round(source.height * k));
  const small = createCanvas(w, h);
  try {
    const ctx = context2d(small, { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const grey = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < grey.length; i++, p += 4) grey[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    return { data: grey, width: w, height: h };
  } finally {
    releaseCanvas(small);
  }
}

/** Does part of the page's print run sideways (see ocr/deskew.ts `sidewaysScore`)? */
export function hasSidewaysText(source: AnyCanvas): boolean {
  return config.ocr.sideways.enabled && sidewaysScore(greyThumb(source)) >= config.ocr.sideways.minScore;
}

const strongWords = (words: RawWord[]) => words.filter((w) => (w.conf ?? 0) >= 80 && (w.text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3).length;

/**
 * Reads the page from a copy turned a quarter each way: sideways print, such as a passport data page scanned on its
 * side, is only legible that way. Both turns are read quickly at the standard size; the one with more confident words
 * is read again enlarged and sharpened (small print), and the better of its two readings is kept. The words keep boxes in
 * the turned copy's frame (lines run left to right there, which the detectors need) with `pageBox` saying where each is
 * on the page. Empty when neither turn reads clearly.
 */
export async function recognizeSideways(source: AnyCanvas, progress?: (fraction: number) => void): Promise<RawWord[]> {
  const read = async (turns: 1 | 3, pass: PassOptions, step: number): Promise<RawWord[]> => {
    const t = quarterTurn(source.width, source.height, turns);
    const turned = createCanvas(t.width, t.height);
    try {
      const ctx = context2d(turned);
      ctx.translate(t.width / 2, t.height / 2);
      ctx.rotate(((turns === 1 ? 90 : -90) * Math.PI) / 180);
      ctx.drawImage(source, -source.width / 2, -source.height / 2);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const words = await recognizePass(turned, { ...pass, angle: await skewOf(turned) }, (f) => progress?.((step + f) / 3));
      return words.map((w) => ({ ...w, pageBox: t.back(w.bbox) }));
    } finally {
      releaseCanvas(turned);
    }
  };
  const quick = [await read(1, {}, 0), await read(3, {}, 1)];
  const scores = quick.map(strongWords);
  const turn = scores[1] > scores[0] ? 1 : 0;
  if (!scores[turn]) return [];
  let best = quick[turn];
  const { main } = extraScales(source.height, source.width, medianWordHeight(best));
  if (main > 1.25) {
    const fine = await read(turn === 0 ? 1 : 3, { enhance: true, scale: main }, 2);
    if (strongWords(fine) > scores[turn]) best = fine;
  }
  return strongWords(best) >= config.ocr.sideways.minStrongWords ? best : [];
}

/** Recognise text on a full-resolution canvas (English); boxes come back in that canvas's pixel coordinates. */
export async function recognize(source: AnyCanvas, progress?: (fraction: number) => void): Promise<RawWord[]> {
  return recognizePass(source, { angle: await skewOf(source) }, progress);
}

/** Median height of the words OCR read with some confidence (source pixels); 0 when it read none. */
export function medianWordHeight(words: RawWord[]): number {
  const hs = words.filter((w) => (w.conf ?? 100) >= 40 && /[\p{L}\p{N}]{2,}/u.test(w.text)).map((w) => w.bbox.h).sort((a, b) => a - b);
  return hs.length ? hs[Math.floor(hs.length / 2)] : 0;
}

/**
 * How much to enlarge a picture for the extra readings. `main` is what small print always got (3x, within the size
 * caps; never below the first pass's own scale for big pictures, and big scans stay at the reduced size). `fine`,
 * when it is clearly more, is the enlargement that brings the words to `targetHeight` (Tesseract reads best there):
 * very small print (a thumbnail of a card) is read at both, because neither size is the better one everywhere.
 */
export function extraScales(width: number, height: number, wordHeight: number): { main: number; fine: number | null } {
  const e = config.ocr.enhance;
  const long = Math.max(width, height);
  const cap = Math.min(e.maxScale, e.maxPixels / long);
  // very large scans: the extra readings are made at the size the first pass used
  const floor = long > e.maxLongEdge ? Math.min(1, e.scanDownscaleTo / long) : 1;
  const wanted = wordHeight > 0 ? e.targetHeight / wordHeight : 3;
  // pictures within the standard size keep the 3x that has always been used (a smaller factor reads some cards worse); larger ones only as much as needed
  const main = Math.max(floor, Math.min(cap, long <= e.fixedScaleUpTo ? 3 : Math.min(3, wanted)));
  const fine = Math.max(floor, Math.min(cap, wanted));
  return { main, fine: fine > main * 1.4 ? fine : null };
}

/**
 * Reads a picture in several passes and returns each pass's words as a reading of their own (see load/passes.ts):
 *  1. English alone at the standard size (the page turned level first when its text slopes);
 *  2. for a document, English again from copies enlarged until the print is comfortably big: as it is, level-stretched
 *     and sharpened, and with locally equalised contrast (small soft cards, phone photos and faint print lose numbers
 *     and labels in the plain pass; each copy loses different ones), as long as the page's time budget lasts;
 *  3. when document languages are chosen, English plus those languages.
 * Each reading is searched on its own and the findings are joined, so no pass can lose what another found.
 */
export async function recognizeReadings(source: AnyCanvas, options: { enhance?: boolean; progress?: (fraction: number) => void; passes?: PassOptions[]; sideways?: boolean } = {}): Promise<RawWord[][]> {
  const started = Date.now();
  const e = config.ocr.enhance;
  const angle = await skewOf(source);
  const readings: RawWord[][] = [];
  const total = () => 1 + (options.passes?.length ?? 5) + (extraLanguages.length ? 1 : 0);
  const report = (i: number, f: number) => options.progress?.(Math.min(1, (i + f) / total()));
  // The page is read as it is first (turning blurs small print, and Tesseract copes with a few degrees); when its text slopes, the
  // turned copies come as extra readings, and each reading is searched on its own.
  readings.push(await recognizePass(source, { angle: 0 }, (f) => report(0, f)));
  let extras: PassOptions[] = [];
  if (options.passes) extras = options.passes;
  else if (options.enhance !== false) {
    const long = Math.max(source.width, source.height);
    // an everyday photo (big, little text) is not worth the time; a scan (big, a page of words) is
    const isScan = long <= e.maxLongEdge || readings[0].length >= e.scanMinWords;
    if (isScan) {
      const { main: scale, fine } = extraScales(source.width, source.height, medianWordHeight(readings[0]));
      const upscaled = scale > 1.25 * Math.min(1, ocrScale(source.width, source.height));
      // (a crooked page: the turned copy at least once, as it is)
      if (upscaled || angle !== 0) extras.push({ scale, angle });
      extras.push({ enhance: true, scale, angle }, { contrast: true, scale, angle });
      if (fine) extras.push({ enhance: true, scale: fine, angle }, { contrast: true, scale: fine, angle });
    }
  }
  if (extraLanguages.length) extras.push({ languages: true, angle });
  for (let i = 0; i < extras.length; i++) {
    // The time budget stops the enhancement passes, never the chosen languages (the last pass).
    const isLanguages = !!extras[i].languages;
    if (!isLanguages && !options.passes && Date.now() - started > e.budgetMs) continue;
    readings.push(await recognizePass(source, extras[i], (f) => report(i + 1, f)));
  }
  // 4. print that runs sideways (a passport data page scanned on its side): read from a quarter-turned copy. Cheap to
  //    rule out (a projection of the ink), so it is only read when the page has some.
  if (options.sideways !== false && !options.passes && hasSidewaysText(source)) {
    const turned = await recognizeSideways(source, (f) => report(total() - 1, f));
    if (turned.length) readings.push(turned);
  }
  return readings;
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
): Promise<RawWord[][][]> {
  const w = await makeWorker(() => {}, config.ocr.languages.join('+'));
  // With document languages chosen, a second worker reads each page with English + those languages and its words are added.
  const w2 = extraLanguages.length ? await makeWorker(() => {}) : null;
  const stop = () => {
    void w.terminate().catch(() => {});
    void w2?.terminate().catch(() => {});
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const out: RawWord[][][] = [];
    for (let i = 0; i < pages.length; i++) {
      if (signal?.aborted) throw new CancelledError();
      progress?.(i, pages.length);
      const page = pages[i];
      const long = Math.max(page.width, page.height);
      const scale = Math.min(options.upscale, options.maxLongEdge / long);
      const { blob, scale: used, level } = await prepareForOcr(page, { scale, binarise: options.binarise, angle: await skewOf(page) });
      try {
        const { data } = await w.recognize(blob, {}, { blocks: true });
        const readings = [wordsOf(data, used, level)];
        if (w2) readings.push(wordsOf((await w2.recognize(blob, {}, { blocks: true })).data, used, level));
        out.push(readings);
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
    await w2?.terminate().catch(() => {});
  }
}

/**
 * OCR over parts of a canvas (pictures placed on a digital PDF page), each read like a picture of its own (several
 * readings, see `recognizeReadings`). Returns readings over the whole canvas: reading k holds every region's k-th
 * reading, boxes in the whole canvas's coordinates and line numbers kept apart between regions.
 */
export async function recognizeRegions(
  source: AnyCanvas,
  regions: { x: number; y: number; w: number; h: number }[],
  options: { enhance?: boolean; progress?: (fraction: number) => void } = {},
): Promise<RawWord[][]> {
  const out: RawWord[][] = [];
  const pad = 4;
  const LINES_APART = 100_000;
  for (let i = 0; i < regions.length; i++) {
    const x = Math.max(0, Math.floor(regions[i].x - pad));
    const y = Math.max(0, Math.floor(regions[i].y - pad));
    const w = Math.min(source.width, Math.ceil(regions[i].x + regions[i].w + pad)) - x;
    const h = Math.min(source.height, Math.ceil(regions[i].y + regions[i].h + pad)) - y;
    if (w < 8 || h < 8) continue;
    const crop = createCanvas(w, h);
    context2d(crop).drawImage(source, x, y, w, h, 0, 0, w, h);
    try {
      const readings = await recognizeReadings(crop, { enhance: options.enhance, progress: (f) => options.progress?.((i + f) / regions.length) });
      const shift = (b: BBox) => ({ ...b, x: b.x + x, y: b.y + y });
      readings.forEach((words, k) => {
        out[k] ??= [];
        // a sideways reading keeps its own frame for `bbox` (still offset, so regions stay apart) and its page box moves with the region
        for (const word of words) out[k].push({ ...word, line: (word.line ?? 0) + i * LINES_APART, bbox: shift(word.bbox), ...(word.pageBox ? { pageBox: shift(word.pageBox) } : {}) });
      });
    } finally {
      releaseCanvas(crop);
    }
  }
  return out;
}

/** Stops the OCR worker and frees its memory (the last image stays in the WASM heap until then). */
export async function disposeOcr(): Promise<void> {
  if (busy > 0) return; // something is being read right now: leave it alone
  const workers = [worker, langWorker];
  worker = null;
  langWorker = null;
  for (const p of workers) if (p) await (await p.catch(() => null))?.terminate();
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
