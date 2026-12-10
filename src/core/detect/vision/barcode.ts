// QR codes and barcodes. The browser's own BarcodeDetector is used when it reads every format we need;
// otherwise zxing-wasm (reader build, self-hosted .wasm, loaded the first time it is needed). Only the
// POSITION of a code is used. What a code says is never read out, kept, shown or logged: the Aadhaar
// Secure QR holds the whole record, and it is masked, not decoded.
import { config } from '../../../config';
import { chooseBarcodeEngine, nativeBarcodeFormats, type BarcodeEngine } from '../../capabilities';
import { releaseCanvas, type AnyCanvas } from '../../canvas';
import type { BBox } from '../types';
import { barcodeScanPlan, containment, cornersToBox, mergeBoxes, toPage, type Region } from './geometry';
import { cropRegion, yieldToMain } from './page';
import { locateCodes } from './codeLocate';
import { lumaOf } from './frame';
import { context2d } from '../../canvas';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export const ZXING_WASM_URL = `${base}/vision/zxing_reader.wasm`;

interface NativeDetectorLike {
  detect(image: ImageBitmapSource): Promise<{ cornerPoints?: { x: number; y: number }[]; boundingBox?: DOMRectReadOnly }[]>;
}
interface NativeCtor {
  new (opts?: { formats?: string[] }): NativeDetectorLike;
}

let engine: Promise<BarcodeEngine> | null = null;
export function barcodeEngine(): Promise<BarcodeEngine> {
  engine ??= nativeBarcodeFormats().then(chooseBarcodeEngine);
  return engine;
}

/** For tests: forget the cached engine choice. */
export function resetBarcodeEngine(): void {
  engine = null;
  zxing = null;
}

type Reader = (region: AnyCanvas) => Promise<{ x: number; y: number }[][]>;

async function nativeReader(): Promise<Reader> {
  const BD = (globalThis as unknown as { BarcodeDetector: NativeCtor }).BarcodeDetector;
  const supported = (await nativeBarcodeFormats()) ?? [];
  const det = new BD({ formats: config.vision.barcode.nativeFormats.filter((f) => supported.includes(f)) });
  return async (canvas) => {
    const found = await det.detect(canvas as ImageBitmapSource);
    return found.map((f) => {
      if (f.cornerPoints?.length) return f.cornerPoints;
      const b = f.boundingBox;
      return b ? [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height }] : [];
    });
  };
}

type ZxingReader = typeof import('zxing-wasm/reader');
let zxing: Promise<ZxingReader> | null = null;

/** Loads zxing-wasm, pointing it at OUR copy of the .wasm: its default is a CDN, which must never be used. */
function loadZxing(): Promise<ZxingReader> {
  zxing ??= import('zxing-wasm/reader').then(async (mod) => {
    await mod.prepareZXingModule({
      overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? ZXING_WASM_URL : prefix + path) },
      fireImmediately: true,
    });
    return mod;
  });
  zxing.catch(() => (zxing = null));
  return zxing;
}

async function wasmReader(): Promise<Reader> {
  const mod = await loadZxing();
  const b = config.vision.barcode;
  return async (canvas) => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const results = await mod.readBarcodes(img, { formats: [...b.zxingFormats] as never, tryHarder: true, tryInvert: true, tryRotate: true, maxNumberOfSymbols: b.maxSymbols });
    // Positions only: `text` and `bytes` are never touched.
    return results.map((r) => [r.position.topLeft, r.position.topRight, r.position.bottomRight, r.position.bottomLeft]);
  };
}

export interface BarcodeResult {
  boxes: BBox[];
  engine: BarcodeEngine;
  /** Boxes found by position (finder patterns, dense square patches, bar patches) rather than decoded. */
  located?: BBox[];
}

export interface DetectBarcodeOptions {
  fullPassOnly?: boolean;
  noUpscale?: boolean;
  signal?: AbortSignal;
  /**
   * The page is a recognised card (Aadhaar, PAN): a code is expected on it, so a decoder-independent search also
   * adds the codes a decoder cannot read (blurred or tiny), including dense square patches without clear finders.
   */
  expectCode?: boolean;
  /** The page was recognised as an ID document of any kind (card or passport): the position search is then less strict (see codeLocate.ts). */
  idPage?: boolean;
}

/** QR codes and barcodes found by position alone (codeLocate.ts), grown by the quiet-zone padding. */
export function locateOnPage(page: AnyCanvas, expectCode: boolean, idPage = false): BBox[] {
  const k = Math.min(1, 1600 / Math.max(page.width, page.height));
  const crop = cropRegion(page, { x: 0, y: 0, w: page.width, h: page.height, scale: k });
  try {
    const img = context2d(crop, { willReadFrequently: true }).getImageData(0, 0, crop.width, crop.height);
    const grey = lumaOf(img.data, img.width, img.height);
    const found = locateCodes({ data: grey.data, width: grey.width, height: grey.height }, { fallback: expectCode, idPage });
    const size = { width: page.width, height: page.height };
    return [...found.qr, ...found.bars]
      .map((b) => cornersToBox([{ x: b.x / k, y: b.y / k }, { x: (b.x + b.w) / k, y: (b.y + b.h) / k }], size))
      .filter((b): b is BBox => !!b);
  } finally {
    releaseCanvas(crop);
  }
}

/**
 * Finds QR codes and barcodes on a page raster. Searches the whole page first and only when that finds
 * nothing tries overlapping tiles, then an enlarged copy (small codes on big scans). Boxes are page
 * pixels, grown by the quiet-zone padding.
 */
export async function detectBarcodes(page: AnyCanvas, opts: DetectBarcodeOptions = {}): Promise<BarcodeResult> {
  const kind = await barcodeEngine();
  let read: Reader;
  try {
    read = kind === 'native' ? await nativeReader() : await wasmReader();
  } catch (err) {
    // no decoder (no WebAssembly, model file missing): the position search still works
    const located = opts.signal?.aborted ? [] : locateOnPage(page, !!opts.expectCode, !!opts.idPage);
    if (!located.length) throw err;
    return { boxes: mergeBoxes(located), engine: kind, located };
  }
  const size = { width: page.width, height: page.height };
  for (const pass of barcodeScanPlan(size, { fullPassOnly: opts.fullPassOnly, noUpscale: opts.noUpscale })) {
    const boxes: BBox[] = [];
    for (const region of pass.regions) {
      if (opts.signal?.aborted) return { boxes: [], engine: kind };
      const crop = cropRegion(page, region as Region);
      try {
        for (const corners of await read(crop)) {
          const box = cornersToBox(corners.map((p) => toPage({ x: p.x, y: p.y, w: 0, h: 0 }, region as Region)), size);
          if (box) boxes.push(box);
        }
      } finally {
        releaseCanvas(crop);
      }
      await yieldToMain();
    }
    if (boxes.length) {
      const decoded = mergeBoxes(boxes);
      // On a card more codes may sit beside the one that was read (front and back, two QR codes): add those found by position.
      if (!opts.expectCode) return { boxes: decoded, engine: kind };
      const extra = locateOnPage(page, true, true).filter((b) => !decoded.some((d) => containment(d, b) > 0.4));
      return { boxes: mergeBoxes([...decoded, ...extra]), engine: kind, located: extra };
    }
  }
  const located = opts.signal?.aborted ? [] : locateOnPage(page, !!opts.expectCode, !!opts.idPage);
  return { boxes: mergeBoxes(located), engine: kind, located };
}
