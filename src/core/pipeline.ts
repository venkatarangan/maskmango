// The job for one file: load -> text layer or OCR -> detect (spec E3). Masking and export happen later, from
// the review state (src/core/review): the original page pixels are kept so every mask can be changed.
// Pages go one at a time, so memory stays bounded.
import { config, type CategoryId, type DpiMode, type NoiseLevel } from '../config';
import { releaseCanvas } from './canvas';
import { detect, localeRegion } from './detect';
import type { AnyCanvas } from './canvas';
import type { Finding, Word } from './detect/types';
import { ENCODABLE } from './export/image';
import { maskedFileName } from './export/filename';
import { CancelledError } from './load/errors';
import { dropDuplicateOcr, groupIntoLines, wordsFromOcr } from './load/geometry';
import { hasLargeImage, ocrImageRegions, resolveDpi } from './load/dpi';
import type { RedactStyle } from './redact';
import { ReviewDocument, type ReviewPageInit } from './review/document';
import { PageKeeper, type HeldPage } from './review/pages';

export interface ProcessSettings {
  categories: Record<CategoryId, boolean>;
  fill: string;
  noise: NoiseLevel;
  paddingRatio: number;
  dpiMode: DpiMode;
  /** Extra OCR languages besides English. */
  languages?: string[];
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

export interface ProcessResult {
  kind: 'image' | 'pdf';
  inputName: string;
  outputName: string;
  /** The pages, findings and masks under review. The masked file is built from it on demand. */
  doc: ReviewDocument;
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

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new CancelledError();
}

function styleOf(settings: ProcessSettings): RedactStyle {
  return { fill: settings.fill, noise: settings.noise, paddingRatio: settings.paddingRatio, minPaddingPx: config.redaction.minPaddingPx };
}

interface PageContext {
  canvas: AnyCanvas;
  words: Word[];
  settings: ProcessSettings;
  signal?: AbortSignal;
  /** Digital PDF pages without pictures cannot hold a face photo: skip that search. */
  mayHaveFaces?: boolean;
  /** Long documents: quicker vision passes. */
  quick?: boolean;
}

/** Text detectors, then the vision ones (QR/barcodes, faces, signatures, bilingual card lines). */
async function detectPage(ctx: PageContext, notes: Set<string>): Promise<Finding[]> {
  const { settings, words } = ctx;
  const { findings, docTypes } = detect(words, { enabled: settings.categories, region: localeRegion() });
  const on = (c: string) => settings.categories[c as CategoryId] === true;
  // Faces need WebAssembly SIMD; where it is missing the option is hidden in Settings and nothing is searched.
  const { probeVision } = await import('./capabilities');
  const wantFace = on('face') && ctx.mayHaveFaces !== false && (await probeVision()).face === 'ready';
  const enabled = (c: string) => (c === 'face' ? wantFace : on(c));
  const { detectVision } = await import('./detect/vision');
  const vision = await detectVision({ page: ctx.canvas, words, findings, docTypes, enabled, signal: ctx.signal, quick: ctx.quick });
  if (vision.problems.includes('qr')) notes.add('QR codes and barcodes could not be searched for in this browser, so check them yourself.');
  if (vision.problems.includes('face')) notes.add('Face photos could not be searched for (the face model did not load), so check them yourself.');
  return [...findings, ...vision.findings]; // box findings are never merged with word findings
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
  let source: HeldPage | null = null;
  try {
    checkAbort(signal);
    onProgress?.({ stage: 'reading', page: 1, pages: 1, fraction: 0 });
    const { recognize, setOcrLanguages } = await import('./ocr');
    await setOcrLanguages(settings.languages ?? []);
    const words = wordsFromOcr(await recognize(canvas, (fraction) => onProgress?.({ stage: 'reading', page: 1, pages: 1, fraction })));
    checkAbort(signal);

    onProgress?.({ stage: 'finding', page: 1, pages: 1 });
    const problems = new Set<string>();
    const findings = await detectPage({ canvas, words, settings, signal }, problems);
    notes.push(...problems);
    checkAbort(signal);

    onProgress?.({ stage: 'masking', page: 1, pages: 1 });
    source = await new PageKeeper().keep(canvas);
    const outputName = maskedFileName(file.name, ENCODABLE.has(mime) ? mime : 'image/png');
    const doc = new ReviewDocument({ kind: 'image', mime, inputName: file.name, outputName, style: styleOf(settings), pages: [{ words, findings, source, widthPt: 0, heightPt: 0 }] });
    return { kind: 'image', inputName: file.name, outputName, doc, usedOcr: true, notes };
  } catch (err) {
    source?.dispose();
    throw err;
  } finally {
    releaseCanvas(canvas);
  }
}

async function processPdf(file: File, opts: ProcessOptions): Promise<ProcessResult> {
  const { settings, onProgress, signal } = opts;
  onProgress?.({ stage: 'opening', page: 0, pages: 0 });
  const pdf = await import('./load/pdf');
  const doc = await pdf.openPdf(new Uint8Array(await file.arrayBuffer()), opts.askPassword ?? (async () => null));
  const pages: ReviewPageInit[] = [];
  const keeper = new PageKeeper();
  const notes: string[] = [];
  let usedOcr = false;
  const problems = new Set<string>();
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
          const { recognize, setOcrLanguages } = await import('./ocr');
          await setOcrLanguages(settings.languages ?? []);
          const ocr = await recognize(canvas, ocrProgress);
          words = groupIntoLines([...layerWords, ...dropDuplicateOcr(layerWords, ocr)]);
        } else if (regions.length) {
          usedOcr = true;
          const { recognizeRegions, setOcrLanguages } = await import('./ocr');
          await setOcrLanguages(settings.languages ?? []);
          const ocr = await recognizeRegions(canvas, regions, ocrProgress);
          words = groupIntoLines([...layerWords, ...dropDuplicateOcr(layerWords, ocr)]);
        } else words = groupIntoLines(layerWords);
        checkAbort(signal);

        onProgress?.({ stage: 'finding', page: i, pages: n });
        const findings = await detectPage({ canvas, words, settings, signal, mayHaveFaces: scanned || info.images.count > 0, quick: n > 3 }, problems);
        checkAbort(signal);

        onProgress?.({ stage: 'masking', page: i, pages: n });
        pages.push({ words, findings, source: await keeper.keep(canvas), widthPt: info.widthPt, heightPt: info.heightPt });
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
    }
    notes.push(...problems);
    const outputName = maskedFileName(file.name, 'application/pdf');
    const review = new ReviewDocument({ kind: 'pdf', mime: 'application/pdf', inputName: file.name, outputName, style: styleOf(settings), pages });
    return { kind: 'pdf', inputName: file.name, outputName, doc: review, usedOcr, notes };
  } catch (err) {
    pages.forEach((p) => p.source.dispose());
    throw err;
  } finally {
    await doc.cleanup().catch(() => {});
    await doc.loadingTask.destroy().catch(() => {});
  }
}
