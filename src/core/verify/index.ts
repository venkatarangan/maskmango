// Double-check (spec C3): builds the real output file for the current state, opens THAT FILE again as
// a stranger would, reads it with a separate OCR worker tuned for sensitivity, runs all the detectors
// on what it finds, and checks the file's structure. It never changes the document and never blocks
// the download; "Mask these too" is a separate, explicit step (see `residualFindings`).
import { config, type CategoryId } from '../../config';
import { canvasToBlob, context2d, createCanvas, releaseCanvas, type AnyCanvas } from '../canvas';
import { localeRegion } from '../detect';
import type { BBox, Finding, Word } from '../detect/types';
import { CancelledError } from '../load/errors';
import { wordsFromOcr } from '../load/geometry';
import { combineReadings } from '../load/passes';
import type { SceneSession } from '../detect/scene/client';
import type { ReviewDocument } from '../review/document';
import { isOwnLabel } from '../redact/labels';
import { analysePage, maxOverlap, readableRemains, type Rect } from './analyse';

export interface VerifyCheck {
  ok: boolean;
  text: string;
}

export interface Residual {
  id: number;
  /** 0-based page index. */
  page: number;
  /** 'visible' = readable text under a mask. */
  category: CategoryId | 'visible';
  /** One box per text line, in page pixels. */
  boxes: BBox[];
  /** A crop of the OUTPUT page around it (never of the original). */
  thumb: Blob;
}

export interface VerifyReport {
  /** The document's `model.version` the report is about; a different version means the edits moved on. */
  version: number;
  residuals: Residual[];
  checks: VerifyCheck[];
  /** Items the user chose to show: mentioned, never reported as leaks. */
  shown: number;
  pages: number;
  /** Words of the output OCR still reads with confidence that are not printed labels or headings (information only). */
  readable: number;
}

export type VerifyStage = 'building' | 'opening' | 'reading' | 'analysing';

export interface VerifyOptions {
  categories: Record<CategoryId, boolean>;
  /** The document is a photo: its output is searched for small text and number plates as well. */
  photo?: boolean;
  region?: string;
  signal?: AbortSignal;
  onProgress?: (stage: VerifyStage, page: number, pages: number) => void;
}

const abortIf = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new CancelledError();
};

/** The output file's pages as canvases, plus the structural checks that apply to its format. */
async function decodeOutput(doc: ReviewDocument, output: Blob, checks: VerifyCheck[]): Promise<AnyCanvas[]> {
  if (doc.kind === 'image') {
    const bitmap = await createImageBitmap(output);
    const canvas = createCanvas(bitmap.width, bitmap.height);
    context2d(canvas).drawImage(bitmap, 0, 0);
    bitmap.close();
    checks.push(await imageMetadataCheck(output));
    return [canvas];
  }
  const pdf = await import('../load/pdf');
  const data = new Uint8Array(await output.arrayBuffer());
  const pdfDoc = await pdf.openPdf(data, async () => null);
  const canvases: AnyCanvas[] = [];
  try {
    let textItems = 0;
    let annotations = 0;
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const page = await pdfDoc.getPage(i);
      textItems += (await page.getTextContent()).items.filter((it) => 'str' in it && it.str.trim()).length;
      annotations += (await page.getAnnotations()).length;
      // Same pixel grid as the page raster, so boxes line up (the 0.01 keeps rounding from adding a column).
      const target = doc.size(i - 1);
      const scale = (target.width - 0.01) / page.getViewport({ scale: 1 }).width;
      canvases.push((await pdf.renderPage(page, scale)).canvas);
      page.cleanup();
    }
    const attachments = await pdfDoc.getAttachments();
    const meta = await pdfDoc.getMetadata();
    const info = (meta.info ?? {}) as Record<string, unknown>;
    const infoLeft = ['Title', 'Author', 'Subject', 'Keywords'].filter((k) => typeof info[k] === 'string' && (info[k] as string).trim());
    checks.push(
      { ok: textItems === 0, text: textItems === 0 ? 'The PDF has no text layer' : `The PDF still has ${textItems} text items` },
      { ok: annotations === 0 && !(attachments && Object.keys(attachments).length), text: annotations === 0 && !(attachments && Object.keys(attachments).length) ? 'No annotations or attachments' : 'The PDF has annotations or attachments' },
      { ok: infoLeft.length === 0 && !meta.metadata, text: infoLeft.length === 0 && !meta.metadata ? 'No title, author or other document details' : `The PDF carries document details (${[...infoLeft, ...(meta.metadata ? ['XMP'] : [])].join(', ')})` },
    );
  } finally {
    await pdfDoc.cleanup().catch(() => {});
    await pdfDoc.loadingTask.destroy().catch(() => {});
  }
  return canvases;
}

/** Looks for an EXIF/XMP block in an image file's first bytes (JPEG APP1, PNG eXIf/iTXt, WebP EXIF/XMP). */
async function imageMetadataCheck(output: Blob): Promise<VerifyCheck> {
  const head = new Uint8Array(await output.slice(0, 200_000).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  const has = /Exif\0\0|eXIf|XML:com\.adobe\.xmp|http:\/\/ns\.adobe\.com\/xap|EXIF|XMP /.test(text);
  return { ok: !has, text: has ? 'The image still carries camera or location details' : 'No camera or location details in the image' };
}

async function crop(page: AnyCanvas, bbox: BBox): Promise<Blob> {
  const pad = Math.max(8, bbox.h * 0.6);
  const x = Math.max(0, Math.floor(bbox.x - pad));
  const y = Math.max(0, Math.floor(bbox.y - pad));
  const w = Math.max(1, Math.min(page.width, Math.ceil(bbox.x + bbox.w + pad)) - x);
  const h = Math.max(1, Math.min(page.height, Math.ceil(bbox.y + bbox.h + pad)) - y);
  const k = Math.min(1, config.verify.thumbMaxWidth / w);
  const out = createCanvas(w * k, h * k);
  context2d(out).drawImage(page, x, y, w, h, 0, 0, out.width, out.height);
  const blob = await canvasToBlob(out, 'image/png');
  releaseCanvas(out);
  return blob;
}

/** QR/barcodes, faces and number plates readable in an output page. Failures to load a reader are not leaks: they are skipped. */
async function visionLeaks(
  page: AnyCanvas,
  categories: Record<CategoryId, boolean>,
  masked: Rect[],
  showing: Rect[],
  scene: SceneSession | null,
  photo: boolean,
  signal?: AbortSignal,
): Promise<{ category: CategoryId; bbox: BBox }[]> {
  const out: { category: CategoryId; bbox: BBox }[] = [];
  const keep = (b: BBox) => maxOverlap(b, showing) < 0.5 && maxOverlap(b, masked) < 0.6;
  if (categories.qr) {
    try {
      const { detectBarcodes } = await import('../detect/vision/barcode');
      for (const bbox of (await detectBarcodes(page, { signal })).boxes) if (keep(bbox)) out.push({ category: 'qr', bbox });
    } catch (err) {
      console.warn('Double-check could not search for QR codes', err instanceof Error ? err.message : ''); // not a leak: nothing to report
    }
  }
  abortIf(signal);
  if (categories.face && scene) {
    try {
      const { faceMask } = await import('../detect/vision/faces');
      for (const f of await scene.faces()) if (keep(f.box)) out.push({ category: 'face', bbox: faceMask(page, f.box) });
    } catch (err) {
      if (signal?.aborted) throw new CancelledError();
      console.warn('Double-check could not search for faces', err instanceof Error ? err.message : ''); // not a leak: nothing to report
    }
  }
  abortIf(signal);
  if (categories.vehicle_plate && photo && scene) {
    try {
      for (const bbox of await scene.plates()) if (keep(bbox)) out.push({ category: 'vehicle_plate', bbox });
    } catch (err) {
      if (signal?.aborted) throw new CancelledError();
      console.warn('Double-check could not search for number plates', err instanceof Error ? err.message : '');
    }
  }
  return out;
}

export async function doubleCheck(doc: ReviewDocument, options: VerifyOptions): Promise<VerifyReport> {
  const { signal, onProgress } = options;
  const pages = doc.pageCount;
  onProgress?.('building', 0, pages);
  // buildOutput returns a file for the state at the moment it resolves, so what was masked and what was
  // shown on purpose can be read right after it (same tick, no edit can slip in between).
  const output = await doc.buildOutput();
  const version = doc.model.version;
  const rects = Array.from({ length: pages }, (_, i) => doc.rects(i));
  const shown = doc.model.shownCount;
  abortIf(signal);

  onProgress?.('opening', 0, pages);
  const checks: VerifyCheck[] = [];
  const canvases = await decodeOutput(doc, output, checks);
  try {
    abortIf(signal);
    const { recognizeIndependent } = await import('../ocr');
    const v = config.verify;
    const ocr = await recognizeIndependent(canvases, { upscale: v.upscale, binarise: v.binarise, maxLongEdge: v.maxLongEdge }, (done, total) => onProgress?.('reading', done, total), signal);

    onProgress?.('analysing', pages, pages);
    const region = options.region ?? localeRegion();
    const residuals: Residual[] = [];
    let id = 1;
    let readable = 0;
    const photo = options.photo === true;
    const { probeVision } = await import('../capabilities');
    const engineReady = (await probeVision()).face === 'ready';
    for (let p = 0; p < pages; p++) {
      const labels = doc.labels(p); // read back from the output, they are ours, not text showing through
      // the last digits of a number that the user chose to keep readable are no leftover either
      const kept = rects[p].flatMap((r) => (r.enabled && r.shown ? [r.shown] : []));
      const wanted = (b: { x: number; y: number; w: number; h: number }) => kept.some((k) => b.x + b.w / 2 >= k.x && b.x + b.w / 2 <= k.x + k.w && b.y + b.h / 2 >= k.y && b.y + b.h / 2 <= k.y + k.h);
      const combined = combineReadings((ocr[p] ?? []).map((r) => wordsFromOcr(r.filter((w) => !isOwnLabel(w, labels) && !wanted(w.bbox)))));
      let words = combined.words;
      const masked: Rect[] = rects[p].filter((r) => r.enabled).map((r) => r.rect);
      const showing: Rect[] = rects[p].filter((r) => !r.enabled).map((r) => r.rect);
      readable += readableRemains(words, showing);
      // The scene engine (faces, plates, small text on signs) looks at the OUTPUT page, like everything here.
      let session: SceneSession | null = null;
      const extra: { category: CategoryId; bbox: BBox }[] = [];
      let sceneOnly: Word[] = [];
      if (engineReady && (options.categories.face || photo)) {
        try {
          const { openScene } = await import('../detect/scene/client');
          session = await openScene(canvases[p], { signal });
          if (photo) {
            const covered = words.filter((w) => (w.conf ?? 100) >= 70 && /[\p{L}\p{N}]{2,}/u.test(w.text)).map((w) => w.bbox);
            const sceneWords = await session.text(covered);
            if (sceneWords.length) {
              const { addSceneWords, numericLineFindings } = await import('../detect/scene/words');
              const added = addSceneWords(words, sceneWords).words;
              sceneOnly = added;
              for (const f of options.categories.phone ? numericLineFindings(added) : []) {
                const bbox = f.bbox!;
                if (maxOverlap(bbox, masked) < 0.6 && maxOverlap(bbox, showing) < 0.5) extra.push({ category: 'phone', bbox });
              }
            }
          }
        } catch (err) {
          if (signal?.aborted) throw new CancelledError();
          console.warn('Double-check could not run the photo search', err instanceof Error ? err.message : '');
        }
      }
      try {
        const { residuals: found } = analysePage({ words, readings: combined.readings, masked, shown: showing }, { categories: options.categories, region });
        if (sceneOnly.length) found.push(...analysePage({ words: sceneOnly, masked, shown: showing }, { categories: options.categories, region, sceneText: true }).residuals);
        // QR codes, barcodes, faces and plates the output still shows (a different kind of leak: no text involved).
        // One that sits on something the person chose to show is not reported.
        for (const v of [...(await visionLeaks(canvases[p], options.categories, masked, showing, session, photo, signal)), ...extra]) {
          residuals.push({ id: id++, page: p, category: v.category, boxes: [v.bbox], thumb: await crop(canvases[p], v.bbox) });
        }
        for (const r of found) residuals.push({ id: id++, page: p, category: r.category, boxes: r.boxes, thumb: await crop(canvases[p], r.bbox) });
      } finally {
        await session?.close();
      }
    }
    return { version, residuals, checks, shown, pages, readable };
  } finally {
    canvases.forEach(releaseCanvas);
  }
}

/** What "Mask these too" adds to the document: one box finding per text line of each residual. */
export function residualFindings(residuals: Residual[]): { page: number; findings: Finding[] }[] {
  const byPage = new Map<number, Finding[]>();
  for (const r of residuals) {
    const list = byPage.get(r.page) ?? [];
    for (const bbox of r.boxes) list.push({ category: r.category === 'visible' ? 'custom' : r.category, bbox, source: 'verify', confidence: 0.9 });
    byPage.set(r.page, list);
  }
  return [...byPage].map(([page, findings]) => ({ page, findings }));
}
