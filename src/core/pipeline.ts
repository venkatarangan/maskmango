// The whole job for one file: load -> text layer or OCR -> detect -> redact -> export (spec E3).
// Pages go one at a time, so memory stays bounded; only small blobs are kept per page.
import { config, type CategoryId, type DpiMode, type NoiseLevel } from '../config';
import { canvasToBlob, context2d, createCanvas, releaseCanvas, type AnyCanvas } from './canvas';
import { detect, localeRegion } from './detect';
import type { Finding, Word } from './detect/types';
import { exportImage } from './export/image';
import { maskedFileName } from './export/filename';
import { buildPdf, type PdfPage } from './export/pdf';
import { CancelledError } from './load/errors';
import { dropDuplicateOcr, groupIntoLines, wordsFromOcr } from './load/geometry';
import { hasLargeImage, ocrImageRegions, resolveDpi } from './load/dpi';
import { boxesForFindings, redactCanvas } from './redact';

export interface ProcessSettings {
  categories: Record<CategoryId, boolean>;
  fill: string;
  noise: NoiseLevel;
  paddingRatio: number;
  dpiMode: DpiMode;
}

export type Stage = 'opening' | 'reading' | 'finding' | 'masking' | 'saving';

export interface Progress {
  stage: Stage;
  /** 1-based page being worked on, and the total. */
  page: number;
  pages: number;
  /** 0..1 within the stage when known (OCR). */
  fraction?: number;
}

export interface PageResult {
  widthPx: number;
  heightPx: number;
  words: Word[];
  findings: Finding[];
  /** The masked page, as shown in the preview (a JPEG for PDF pages). */
  masked: Blob;
  /** The page before masking, for "Show original" (downscaled for PDF pages). */
  original: Blob;
}

export interface ProcessResult {
  kind: 'image' | 'pdf';
  inputName: string;
  pages: PageResult[];
  output: Blob;
  outputName: string;
  /** Items masked per category, most first. */
  counts: { category: CategoryId; count: number }[];
  total: number;
  usedOcr: boolean;
  notes: string[];
}

export interface ProcessOptions {
  settings: ProcessSettings;
  onProgress?: (p: Progress) => void;
  /** Called when a PDF asks for a password; resolve null to give up. */
  askPassword?: (wrong: boolean) => Promise<string | null>;
  signal?: AbortSignal;
}

const PREVIEW_EDGE = 1400;

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new CancelledError();
}

function detectPage(words: Word[], settings: ProcessSettings): Finding[] {
  return detect(words, { enabled: settings.categories, region: localeRegion() }).findings;
}

function maskPage(canvas: AnyCanvas, words: Word[], findings: Finding[], settings: ProcessSettings): void {
  const boxes = boxesForFindings(findings, words, (c) => settings.categories[c as CategoryId] === true);
  redactCanvas(canvas, boxes, { fill: settings.fill, noise: settings.noise, paddingRatio: settings.paddingRatio, minPaddingPx: config.redaction.minPaddingPx });
}

function tally(pages: PageResult[], settings: ProcessSettings) {
  const counts = new Map<CategoryId, number>();
  for (const p of pages) for (const f of p.findings) if (settings.categories[f.category]) counts.set(f.category, (counts.get(f.category) ?? 0) + 1);
  const list = [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
  return { counts: list, total: list.reduce((n, c) => n + c.count, 0) };
}

/** A downscaled JPEG of the page for "Show original". */
async function previewOf(canvas: AnyCanvas): Promise<Blob> {
  const scale = Math.min(1, PREVIEW_EDGE / Math.max(canvas.width, canvas.height));
  const small = createCanvas(canvas.width * scale, canvas.height * scale);
  context2d(small).drawImage(canvas, 0, 0, small.width, small.height);
  const blob = await canvasToBlob(small, 'image/jpeg', 0.75);
  releaseCanvas(small);
  return blob;
}

export async function processFile(file: File, kind: 'image' | 'pdf', mime: string, opts: ProcessOptions): Promise<ProcessResult> {
  return kind === 'pdf' ? processPdf(file, opts) : processImage(file, mime, opts);
}

async function processImage(file: File, mime: string, opts: ProcessOptions): Promise<ProcessResult> {
  const { settings, onProgress, signal } = opts;
  const notes: string[] = [];
  onProgress?.({ stage: 'opening', page: 1, pages: 1 });
  const { loadImage } = await import('./load/image');
  const { canvas, scaledDown } = await loadImage(file);
  if (scaledDown) notes.push('This photo is very large, so it was reduced in size to fit in memory.');
  try {
    checkAbort(signal);
    onProgress?.({ stage: 'reading', page: 1, pages: 1, fraction: 0 });
    const { recognize } = await import('./ocr');
    const words = wordsFromOcr(await recognize(canvas, (fraction) => onProgress?.({ stage: 'reading', page: 1, pages: 1, fraction })));
    checkAbort(signal);

    onProgress?.({ stage: 'finding', page: 1, pages: 1 });
    const findings = detectPage(words, settings);

    onProgress?.({ stage: 'masking', page: 1, pages: 1 });
    maskPage(canvas, words, findings, settings);
    onProgress?.({ stage: 'saving', page: 1, pages: 1 });
    const output = await exportImage(canvas, mime);
    const page: PageResult = { widthPx: canvas.width, heightPx: canvas.height, words, findings, masked: output, original: file };
    return { kind: 'image', inputName: file.name, pages: [page], output, outputName: maskedFileName(file.name, output.type), ...tally([page], settings), usedOcr: true, notes };
  } finally {
    releaseCanvas(canvas);
  }
}

async function processPdf(file: File, opts: ProcessOptions): Promise<ProcessResult> {
  const { settings, onProgress, signal } = opts;
  onProgress?.({ stage: 'opening', page: 0, pages: 0 });
  const pdf = await import('./load/pdf');
  const doc = await pdf.openPdf(new Uint8Array(await file.arrayBuffer()), opts.askPassword ?? (async () => null));
  const pages: PageResult[] = [];
  const pdfPages: PdfPage[] = [];
  const notes: string[] = [];
  let usedOcr = false;
  try {
    const n = doc.numPages;
    for (let i = 1; i <= n; i++) {
      checkAbort(signal);
      onProgress?.({ stage: 'reading', page: i, pages: n });
      const page = await doc.getPage(i);
      const { info, text } = await pdf.inspectPage(page);
      const scanned = hasLargeImage(info.images, info.widthPt, info.heightPt);
      const dpi = resolveDpi(settings.dpiMode, info.images, scanned);
      const scale = pdf.safeScale(info.widthPt, info.heightPt, dpi);
      const { canvas, transform } = await pdf.renderPage(page, scale);
      try {
        // Text layer first (plus typed-in form fields); OCR when it is nearly empty or a big picture covers
        // the page, and over smaller placed pictures (a pasted ID photo) when there are only a few.
        const layerWords = [...pdf.textLayerWords(text, transform), ...(await pdf.formFieldWords(page, transform))];
        const wholePage = info.textChars < config.ocr.pdfMinTextChars || scanned;
        const regions = wholePage ? [] : ocrImageRegions(info.images, transform, canvas);
        const ocrProgress = (fraction: number) => onProgress?.({ stage: 'reading', page: i, pages: n, fraction });
        let words: Word[];
        if (wholePage || regions.length > config.ocr.pdfMaxImageRegions) {
          usedOcr = true;
          const { recognize } = await import('./ocr');
          const ocr = await recognize(canvas, ocrProgress);
          words = groupIntoLines([...layerWords, ...dropDuplicateOcr(layerWords, ocr)]);
        } else if (regions.length) {
          usedOcr = true;
          const { recognizeRegions } = await import('./ocr');
          const ocr = await recognizeRegions(canvas, regions, ocrProgress);
          words = groupIntoLines([...layerWords, ...dropDuplicateOcr(layerWords, ocr)]);
        } else words = groupIntoLines(layerWords);
        checkAbort(signal);

        onProgress?.({ stage: 'finding', page: i, pages: n });
        const findings = detectPage(words, settings);

        const original = await previewOf(canvas);
        onProgress?.({ stage: 'masking', page: i, pages: n });
        maskPage(canvas, words, findings, settings);
        const masked = await canvasToBlob(canvas, 'image/jpeg', config.output.pdf.jpegQuality);
        pages.push({ widthPx: canvas.width, heightPx: canvas.height, words, findings, masked, original });
        pdfPages.push({ jpeg: new Uint8Array(await masked.arrayBuffer()), widthPt: info.widthPt, heightPt: info.heightPt });
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
    }
    onProgress?.({ stage: 'saving', page: n, pages: n });
    const output = await buildPdf(pdfPages);
    return { kind: 'pdf', inputName: file.name, pages, output, outputName: maskedFileName(file.name, 'application/pdf'), ...tally(pages, settings), usedOcr, notes };
  } finally {
    await doc.cleanup().catch(() => {});
    await doc.loadingTask.destroy().catch(() => {});
  }
}
