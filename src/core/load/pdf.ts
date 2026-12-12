// PDF loading with pdf.js (self-hosted worker, no CDN): open (asking for a password when needed),
// read the text layer, find pictures, render a page at the chosen DPI.
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { config } from '../../config';
import { createCanvas, context2d, type AnyCanvas } from '../canvas';
import type { BBox } from '../detect/types';
import { scanImages, type OpsTable, type PageImages } from './dpi';
import { charWeight, dropRepeatedWords, textItemWords, type RawWord, type TextMeasure } from './geometry';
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
  // ENABLE_STORAGE draws every annotation, form fields included, with their current values, so what
  // is typed into a filled form is in the raster that gets masked (and in the verification render).
  // pdf.js types want an HTMLCanvasElement; it also draws to an OffscreenCanvas.
  await page.render({ canvasContext: ctx as CanvasRenderingContext2D, canvas: canvas as HTMLCanvasElement, viewport, annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE }).promise;
  return { canvas, transform: viewport.transform };
}

type TextContentLike = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;

const MEASURE_SIZE = 100; // measure at a large size so rounding does not matter

/**
 * measureText-based width function for a font family, or undefined when no canvas is available.
 * pdf.js reports a CSS-style family for each font (the embedded font when it could be loaded, else a
 * fallback such as sans-serif), which is what the canvas measures with.
 */
function measurer(family: string | undefined): TextMeasure | undefined {
  try {
    const ctx = context2d(createCanvas(1, 1)) as { font: string; measureText(t: string): { width: number } };
    ctx.font = `${MEASURE_SIZE}px ${family || 'sans-serif'}`;
    return (text) => ctx.measureText(text).width;
  } catch {
    return undefined;
  }
}

/** The text layer as word boxes in the page raster's coordinates. */
export function textLayerWords(text: TextContentLike, transform: number[]): RawWord[] {
  const out: RawWord[] = [];
  const measures = new Map<string, TextMeasure | undefined>();
  for (const item of text.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const family = text.styles?.[item.fontName]?.fontFamily;
    const key = family ?? '';
    if (!measures.has(key)) measures.set(key, measurer(family));
    out.push(...textItemWords({ str: item.str, transform: item.transform, width: item.width, height: item.height }, transform, measures.get(key)));
  }
  return dropRepeatedWords(out);
}

/**
 * Values typed into form fields (text boxes, drop-downs). They are not part of the page's text layer,
 * so they are read from the widget annotations and placed in each field's rectangle: one word per
 * space-separated token, one row per line of a multi-line value. Boxes are rough (the rectangle, not
 * the glyphs), which only means the mask is a little generous.
 */
export async function formFieldWords(page: PDFPageProxy, transform: number[]): Promise<RawWord[]> {
  let annotations: unknown[];
  try {
    annotations = (await page.getAnnotations({ intent: 'display' })) as unknown[];
  } catch {
    return [];
  }
  const out: RawWord[] = [];
  for (const raw of annotations) {
    const a = raw as { subtype?: string; fieldType?: string; fieldValue?: unknown; rect?: number[]; hidden?: boolean };
    if (a.subtype !== 'Widget' || a.hidden || !a.rect || a.rect.length < 4) continue;
    if (a.fieldType !== 'Tx' && a.fieldType !== 'Ch') continue; // check boxes and radio buttons hold no text
    const value = Array.isArray(a.fieldValue) ? a.fieldValue.join('\n') : typeof a.fieldValue === 'string' ? a.fieldValue : '';
    out.push(...fieldValueWords(value, a.rect, transform));
  }
  return out;
}

/** Where typed text boxes and stamps sit (raster pixels). They are drawn on the page but are not in the text layer. */
export async function annotationBoxes(page: PDFPageProxy, transform: number[]): Promise<BBox[]> {
  let annotations: unknown[];
  try {
    annotations = (await page.getAnnotations({ intent: 'display' })) as unknown[];
  } catch {
    return [];
  }
  return annotations.flatMap((raw) => {
    const a = raw as { subtype?: string; rect?: number[]; hidden?: boolean };
    if ((a.subtype !== 'FreeText' && a.subtype !== 'Stamp') || a.hidden || !a.rect || a.rect.length < 4) return [];
    const box = rasterBox(a.rect, transform);
    return box.w > 0 && box.h > 0 ? [box] : [];
  });
}

/** A rectangle in PDF user space as a box in raster pixels. */
function rasterBox(rect: number[], transform: number[]): BBox {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [px, py] of [[rect[0], rect[1]], [rect[2], rect[3]]] as [number, number][]) {
    xs.push(transform[0] * px + transform[2] * py + transform[4]);
    ys.push(transform[1] * px + transform[3] * py + transform[5]);
  }
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.abs(xs[1] - xs[0]), h: Math.abs(ys[1] - ys[0]) };
}

/** Words of one field value laid out inside its rectangle (PDF user space) as boxes in raster pixels. */
export function fieldValueWords(value: string, rect: number[], transform: number[]): RawWord[] {
  const rows = value.split(/\r\n|\r|\n/).filter((r) => r.trim());
  if (!rows.length) return [];
  const { x: x0, y: y0, w, h } = rasterBox(rect, transform);
  if (w <= 0 || h <= 0) return [];
  const rowH = h / rows.length;
  const out: RawWord[] = [];
  rows.forEach((row, r) => {
    const tokens = [...row.matchAll(/\S+/g)];
    const total = [...row].reduce((n, ch) => n + charWeight(ch), 0) || 1;
    let pos = 0;
    let at = 0;
    for (const t of tokens) {
      while (at < t.index!) pos += charWeight(row[at++]);
      const start = pos;
      for (const ch of t[0]) pos += charWeight(ch);
      at = t.index! + t[0].length;
      out.push({ text: t[0], bbox: { x: x0 + (start / total) * w, y: y0 + r * rowH, w: Math.max(1, ((pos - start) / total) * w), h: rowH } });
    }
  });
  return out;
}
