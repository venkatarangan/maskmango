// Helpers for the processing tests: fixtures with their JSON sidecars, upload + download, pixel checks.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { expect } from './fixtures';
import { HEAVY, scaled } from './timing';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Region {
  category?: string;
  label?: string;
  text?: string;
  bbox: Box;
  page?: number;
}
export interface Fixture {
  name: string;
  file: string;
  path: string;
  kind: 'image' | 'pdf';
  mime: string;
  width?: number;
  height?: number;
  pageSizePt?: [number, number];
  pages?: number;
  pii: Region[];
  keep: Region[];
  sourceMetadata?: { title?: string; author?: string };
}

const dir = path.resolve(import.meta.dirname, '../fixtures');

export function fixture(name: string): Fixture {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
  return { ...meta, name, path: path.join(dir, meta.file) };
}

/** The default download name: nothing of the original one. */
export const randomName = (ext: string) => new RegExp(`^masked-[a-z0-9]{8}\\.${ext}$`);

export interface Processed {
  summary: string;
  chips: string[];
  filename: string;
  bytes: Buffer;
}

/** Presses Download and returns the file the browser receives (built from the current masks). */
export async function downloadOutput(page: Page): Promise<{ bytes: Buffer; filename: string; url: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Download/ }).click()]);
  return { bytes: fs.readFileSync(await download.path()), filename: download.suggestedFilename(), url: download.url() };
}

/** Uploads a file, waits for the result screen, downloads the masked file. */
export async function maskFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<Processed> {
  await page.locator('input[type=file]').first().setInputFiles(file);
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: HEAVY });
  const summary = (await page.getByTestId('summary').innerText()).replace(/\s+/g, ' ').trim();
  const chips = await page.locator('.chips .chip').allInnerTexts();
  const { bytes, filename } = await downloadOutput(page);
  return { summary, chips, filename, bytes };
}

/**
 * Waits until the viewer has drawn the current masks. The stage says which masks version and page are
 * current and the canvas says what it last drew, so this waits on state, not on time.
 */
export async function waitForDraw(page: Page, mode: 'masked' | 'original' = 'masked'): Promise<void> {
  await page.waitForFunction(
    (m) => {
      const stage = document.querySelector<HTMLElement>('[data-testid=stage]');
      const canvas = document.querySelector<HTMLElement>('[data-testid=page-canvas]');
      return !!stage && !!canvas && canvas.dataset.drawn === `${stage.dataset.version}:${stage.dataset.page}:${m}`;
    },
    mode,
    { timeout: scaled(15_000) },
  );
}

/** Waits until the background build has finished for the current masks (Download and Share are then instant). */
export async function waitForPrepared(page: Page): Promise<void> {
  await expect(page.getByTestId('actions')).toHaveAttribute('data-prepared', 'true', { timeout: scaled(30_000) });
}

/** Share of dark pixels in boxes (given in page-raster pixels) of the viewer's canvas. */
export async function canvasDark(page: Page, boxes: Box[], rasterWidth: number): Promise<number[]> {
  return page.getByTestId('page-canvas').evaluate((c: HTMLCanvasElement, args) => {
    const k = c.width / args.rasterWidth;
    const ctx = c.getContext('2d')!;
    return args.boxes.map((b) => {
      const d = ctx.getImageData(Math.round(b.x * k), Math.round(b.y * k), Math.max(1, Math.round(b.w * k)), Math.max(1, Math.round(b.h * k))).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 90) dark++;
      return dark / (d.length / 4);
    });
  }, { boxes, rasterWidth });
}

export interface RegionStats {
  /** Share of pixels darker than the threshold. */
  dark: number;
  /** Mean absolute difference to the reference image over the same box (0 when no reference). */
  diff: number;
}

/**
 * Decodes the image(s) inside the browser and measures boxes: how dark each box is, and how different
 * it is from a reference image (the original) of the same size.
 */
export async function measure(page: Page, image: { bytes: Buffer; mime: string }, boxes: Box[], reference?: { bytes: Buffer; mime: string }): Promise<{ stats: RegionStats[]; width: number; height: number }> {
  return page.evaluate(
    async ({ img, boxes, ref }) => {
      const toBitmap = async (b64: string, mime: string) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return createImageBitmap(new Blob([arr], { type: mime }));
      };
      const pixels = (bmp: ImageBitmap) => {
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(bmp, 0, 0);
        return ctx.getImageData(0, 0, bmp.width, bmp.height);
      };
      const a = await toBitmap(img.b64, img.mime);
      const pa = pixels(a);
      const pr = ref ? pixels(await toBitmap(ref.b64, ref.mime)) : null;
      const lum = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const stats = boxes.map((b) => {
        let dark = 0;
        let n = 0;
        let diff = 0;
        for (let y = Math.max(0, Math.round(b.y)); y < Math.min(pa.height, Math.round(b.y + b.h)); y++) {
          for (let x = Math.max(0, Math.round(b.x)); x < Math.min(pa.width, Math.round(b.x + b.w)); x++) {
            const i = (y * pa.width + x) * 4;
            n++;
            if (lum(pa.data, i) < 90) dark++;
            if (pr && pr.width === pa.width) diff += Math.abs(lum(pa.data, i) - lum(pr.data, (y * pr.width + x) * 4));
          }
        }
        return { dark: n ? dark / n : 0, diff: n ? diff / n : 0 };
      });
      return { stats, width: pa.width, height: pa.height };
    },
    { img: { b64: image.bytes.toString('base64'), mime: image.mime }, boxes, ref: reference ? { b64: reference.bytes.toString('base64'), mime: reference.mime } : null },
  );
}

/** A box shrunk towards its centre (glyph area is smaller than the DOM box of its text). */
export const shrink = (b: Box, fx = 0.05, fy = 0.2): Box => ({ x: b.x + b.w * fx, y: b.y + b.h * fy, w: b.w * (1 - 2 * fx), h: b.h * (1 - 2 * fy) });

/** The JPEG bytes of each page of a PDF made by MaskMango (one picture per page), plus page sizes. */
export async function pdfPageImages(bytes: Buffer): Promise<{ jpeg: Buffer; widthPt: number; heightPt: number; widthPx: number; heightPx: number }[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPages().map((page) => {
    const xobjects = page.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    const first = xobjects.entries()[0][1];
    const stream = doc.context.lookup(first) as PDFRawStream;
    const filter = stream.dict.get(PDFName.of('Filter'));
    expect(filter instanceof PDFName ? filter.asString() : (filter as PDFArray)?.toString()).toContain('DCTDecode');
    const { width, height } = page.getSize();
    const px = (k: string) => (stream.dict.get(PDFName.of(k)) as PDFNumber).asNumber();
    return { jpeg: Buffer.from(stream.contents), widthPt: width, heightPt: height, widthPx: px('Width'), heightPx: px('Height') };
  });
}

/** Text items, page count and metadata of a PDF, read with pdf.js (Node build). */
export async function inspectPdf(bytes: Buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  let textItems = 0;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    textItems += content.items.length;
    text += content.items.map((it) => ('str' in it ? it.str : '')).join(' ');
  }
  const meta = await doc.getMetadata();
  const info = meta.info as Record<string, unknown>;
  const attachments = await doc.getAttachments();
  const annotations = (await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => (await (await doc.getPage(i + 1)).getAnnotations()).length))).reduce((a, b) => a + b, 0);
  const pages = doc.numPages;
  await doc.loadingTask.destroy();
  return { pages, textItems, text, info, hasXmp: !!meta.metadata, attachments: attachments ? Object.keys(attachments).length : 0, annotations };
}

/**
 * Barcodes and QR codes that a stranger could still read from an image file: the file is decoded in the
 * browser and read with zxing-wasm here in Node (an independent reader, not the app's own code path).
 * Only how many there are is returned; what they say is not looked at.
 */
export async function countCodes(page: Page, image: { bytes: Buffer; mime: string }): Promise<number> {
  const raw = await page.evaluate(async ({ b64, mime }) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([arr], { type: mime }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
    let s = '';
    const bytes = new Uint8Array(d.data.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { w: d.width, h: d.height, b64: btoa(s) };
  }, { b64: image.bytes.toString('base64'), mime: image.mime });
  const { readBarcodes } = await import('zxing-wasm/reader');
  const data = new Uint8ClampedArray(Buffer.from(raw.b64, 'base64'));
  const results = await readBarcodes({ data, width: raw.w, height: raw.h, colorSpace: 'srgb' } as ImageData, { tryHarder: true, tryInvert: true, tryRotate: true, maxNumberOfSymbols: 8 });
  return results.length;
}
