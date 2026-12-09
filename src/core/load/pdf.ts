// PDF loading with pdf.js (self-hosted worker, no CDN): open (asking for a password when needed),
// read the text layer, find pictures, render a page at the chosen DPI.
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { config } from '../../config';
import { createCanvas, context2d, type AnyCanvas } from '../canvas';
import { scanImages, type OpsTable, type PageImages } from './dpi';
import { textItemWords, type RawWord } from './geometry';
import { UserError } from './errors';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const base = import.meta.env.BASE_URL;

export type PasswordPrompt = (wrong: boolean) => Promise<string | null>;

export async function openPdf(data: Uint8Array, askPassword: PasswordPrompt): Promise<PDFDocumentProxy> {
  const task = pdfjs.getDocument({
    data,
    wasmUrl: `${base}pdfjs/wasm/`,
    standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
    cMapUrl: `${base}pdfjs/cmaps/`,
    cMapPacked: true,
    iccUrl: `${base}pdfjs/iccs/`,
    enableXfa: false,
  });
  task.onPassword = (update: (password: string) => void, reason: number) => {
    askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD).then((pw) => {
      if (pw === null) void task.destroy();
      else update(pw);
    });
  };
  try {
    const doc = await task.promise;
    if (doc.numPages > config.limits.maxPages) {
      await task.destroy();
      throw new UserError(`This PDF has ${doc.numPages} pages. The limit is ${config.limits.maxPages}.`);
    }
    return doc;
  } catch (err) {
    if (err instanceof UserError) throw err;
    const name = (err as { name?: string })?.name;
    if (name === 'PasswordException' || /destroyed/i.test(String((err as Error)?.message))) throw new UserError('A password is needed to open this PDF.');
    if (name === 'InvalidPDFException') throw new UserError('This file is not a valid PDF, or it is damaged.');
    throw new UserError('This PDF could not be opened. It may be damaged or use a feature this browser cannot read.');
  }
}

export interface PdfPageInfo {
  widthPt: number;
  heightPt: number;
  images: PageImages;
  /** Non-space characters in the text layer. */
  textChars: number;
}

/** Page size (as displayed, rotation applied), pictures and the amount of text. */
export async function inspectPage(page: PDFPageProxy): Promise<{ info: PdfPageInfo; text: Awaited<ReturnType<PDFPageProxy['getTextContent']>> }> {
  const vp = page.getViewport({ scale: 1 });
  const [ops, text] = await Promise.all([page.getOperatorList(), page.getTextContent()]);
  const images = scanImages(ops, pdfjs.OPS as unknown as OpsTable);
  let textChars = 0;
  for (const it of text.items) if ('str' in it) textChars += it.str.replace(/\s/g, '').length;
  return { info: { widthPt: vp.width, heightPt: vp.height, images, textChars }, text };
}

/** Pixels per point so the raster stays within the canvas safety limit. */
export function safeScale(widthPt: number, heightPt: number, dpi: number): number {
  const wanted = dpi / 72;
  const pixels = widthPt * wanted * (heightPt * wanted);
  return pixels > config.limits.maxRasterPixels ? wanted * Math.sqrt(config.limits.maxRasterPixels / pixels) : wanted;
}

export async function renderPage(page: PDFPageProxy, scale: number): Promise<{ canvas: AnyCanvas; transform: number[] }> {
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = context2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // pdf.js types want an HTMLCanvasElement; it also draws to an OffscreenCanvas.
  await page.render({ canvasContext: ctx as CanvasRenderingContext2D, canvas: canvas as HTMLCanvasElement, viewport }).promise;
  return { canvas, transform: viewport.transform };
}

/** The text layer as word boxes in the page raster's coordinates. */
export function textLayerWords(text: Awaited<ReturnType<PDFPageProxy['getTextContent']>>, transform: number[]): RawWord[] {
  const out: RawWord[] = [];
  for (const item of text.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    out.push(...textItemWords({ str: item.str, transform: item.transform, width: item.width, height: item.height }, transform));
  }
  return out;
}
