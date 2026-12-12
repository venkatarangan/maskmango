// The job for one file: load -> text layer or OCR -> detect (spec E3). Masking and export happen later, from
// the review state (src/core/review): the original page pixels are kept so every mask can be changed.
// Pages go one at a time, so memory stays bounded.
import { config, type CategoryId, type DpiMode, type NoiseLevel } from '../config';
import { context2d, createCanvas, releaseCanvas } from './canvas';
import { classify, pixelStats, wantsScene, type SceneKind } from './detect/classify';
import { detect, localeRegion } from './detect';
import { findingBoxes } from './detect/boxes';
import { boundTallBoxes } from './detect/sanity';
import { unionBox } from './detect/text';
import type { AnyCanvas } from './canvas';
import type { BBox, Finding, Word } from './detect/types';
import { ENCODABLE } from './export/image';
import { maskedFileName } from './export/filename';
import { CancelledError } from './load/errors';
import { groupIntoLines, wordsFromOcr, type RawWord } from './load/geometry';
import { combineReadings, type Reading } from './load/passes';
import { erasureBox, inkRegions } from './load/uncovered';
import { detectReadings } from './detect/readings';
import type { DocType } from './detect/templates';
import { hasLargeImage, ocrImageRegions, resolveDpi } from './load/dpi';
import type { RedactStyle } from './redact';
import { ReviewDocument, type ReviewPageInit } from './review/document';
import { PageKeeper, type HeldPage } from './review/pages';

/** Share of box `a` that lies inside box `b`. */
function share(a: BBox, b: BBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, a.w * a.h) : 0;
}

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
  /** 0..1 within the stage when known (OCR, photo search). */
  fraction?: number;
  /** What the stage is doing, when that is more than its name ("Looking for faces"). */
  detail?: string;
}

export interface ProcessResult {
  kind: 'image' | 'pdf';
  inputName: string;
  outputName: string;
  /** The pages, findings and masks under review. The masked file is built from it on demand. */
  doc: ReviewDocument;
  usedOcr: boolean;
  notes: string[];
  /** Per page: the kinds of document it was recognised as. Used to check that what such a document must have masked is masked. */
  docTypes: DocType[][];
  /** 'photo' or 'mixed' when the photo search (small text on signs, number plates) was run on a page. */
  sceneKind?: SceneKind;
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
  /** Several OCR readings of the page (small pictures); `words` is their combined list. Searched one by one, findings joined. */
  readings?: Reading[];
  settings: ProcessSettings;
  signal?: AbortSignal;
  /** Digital PDF pages without pictures cannot hold a face photo: skip that search. */
  mayHaveFaces?: boolean;
  /** Long documents: quicker vision passes. */
  quick?: boolean;
  /** Pictures only: a photograph may need the scene search (small text, plates); PDF pages never do. */
  allowScene?: boolean;
  onDetail?: (detail: string, fraction?: number) => void;
}

interface PageDetection {
  findings: Finding[];
  /** The words, plus those read from small text in the scene. */
  words: Word[];
  kind: SceneKind;
  /** The kinds of document the page was recognised as (Aadhaar, PAN, passport...). */
  docTypes: DocType[];
}

const SCENE_STAGES: Record<string, string> = {
  faces: 'Looking for faces…',
  plates: 'Looking for number plates…',
  'text-find': 'Looking for small text…',
  'text-read': 'Reading small text…',
};

/** Text detectors, then the photo search (small text), then the vision ones (QR/barcodes, faces, plates, signatures, bilingual card lines). */
async function detectPage(ctx: PageContext, notes: Set<string>): Promise<PageDetection> {
  const { settings, signal } = ctx;
  let words = ctx.words;
  const region = localeRegion();
  const first = ctx.readings ? detectReadings(ctx.readings, words, { enabled: settings.categories, region }) : detect(words, { enabled: settings.categories, region });
  let findings = first.findings;
  const on = (c: string) => settings.categories[c as CategoryId] === true;

  // Photo or document? Photos get the scene search; ID cards and scans do not pay for it.
  let kind: SceneKind = 'document';
  if (ctx.allowScene) {
    const thumb = createCanvas(Math.max(1, Math.round(ctx.canvas.width * Math.min(1, 200 / Math.max(ctx.canvas.width, ctx.canvas.height)))), Math.max(1, Math.round(ctx.canvas.height * Math.min(1, 200 / Math.max(ctx.canvas.width, ctx.canvas.height)))));
    try {
      const c = context2d(thumb, { willReadFrequently: true });
      c.drawImage(ctx.canvas, 0, 0, thumb.width, thumb.height);
      const img = c.getImageData(0, 0, thumb.width, thumb.height);
      const stats = pixelStats(img.data, img.width, img.height);
      const cl = classify({ width: ctx.canvas.width, height: ctx.canvas.height, words, findings, docTypes: first.docTypes, stats });
      console.info('[classify]', cl.kind, JSON.stringify({ ...cl.signals, ...stats }));
      kind = cl.kind;
    } finally {
      releaseCanvas(thumb);
    }
  }
  const scene = wantsScene(kind);

  // Faces need WebAssembly with SIMD (ONNX Runtime uses it too); where it is missing the option is hidden in Settings and nothing is searched.
  const { probeVision } = await import('./capabilities');
  const engineReady = (await probeVision()).face === 'ready';
  const wantFace = on('face') && ctx.mayHaveFaces !== false && engineReady;
  const wantPlate = on('vehicle_plate') && scene && engineReady;
  const wantText = scene && engineReady;
  const aadhaarFront = first.docTypes.includes('aadhaar-front');
  const wantSession = engineReady && (wantFace || wantPlate || wantText || aadhaarFront);

  let session: import('./detect/scene/client').SceneSession | null = null;
  if (wantSession) {
    try {
      const { openScene } = await import('./detect/scene/client');
      session = await openScene(ctx.canvas, {
        signal,
        onProgress: (p) => ctx.onDetail?.(SCENE_STAGES[p.stage] ?? 'Searching the photo…', p.fraction),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      console.warn('Photo search could not start', err instanceof Error ? err.message : '');
    }
  }
  try {
    if (session && wantText) {
      try {
        const sceneWords = await session.text(coveredBoxes(words));
        if (sceneWords.length) {
          const { addSceneWords, numericLineFindings } = await import('./detect/scene/words');
          const added = addSceneWords(words, sceneWords);
          words = [...words, ...added.words];
          // Small text is searched on its own and only by the rules (phone, email, ID numbers, plates): label
          // proximity and card templates need the real lines of a document and misfire on scattered sign text.
          const known = findings.map((f) => ({ category: f.category, box: unionBox(findingBoxes(f, words)) }));
          const fromScene = detect(added.words, { enabled: settings.categories, region })
            .findings.filter((f) => f.source === 'rule')
            // what the page OCR already found (the same number read twice) is not added again
            .filter((f) => {
              const box = unionBox(findingBoxes(f, words));
              return !known.some((k) => k.category === f.category && Math.max(share(box, k.box), share(k.box, box)) >= 0.6);
            });
          findings = [...findings, ...fromScene];
          if (on('phone')) {
            // A line of digits is masked whole (the ends are what the recogniser misses); the narrower phone findings it covers are dropped.
            const lines = numericLineFindings(added.words);
            const covers = (f: Finding) => f.category === 'phone' && !f.bbox && lines.some((l) => share(unionBox(findingBoxes(f, words)), l.bbox!) >= 0.6);
            findings = [...findings.filter((f) => !covers(f)), ...lines];
          }
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        notes.add('Small text on signs could not be searched for, so check signs and number plates yourself.');
        console.warn('Scene text search failed', err instanceof Error ? err.message : '');
      }
    }
    const enabled = (c: string) => (c === 'face' ? wantFace : c === 'vehicle_plate' ? wantPlate : on(c));
    const { detectVision, snapFindings } = await import('./detect/vision');
    // On a recognised card OCR boxes can be taller than the printing: the line boxes are cut down to the ink first,
    // so that what the vision steps measure against (the names, the address) is the printing, not the noise.
    if (first.docTypes.length) findings = snapFindings(ctx.canvas, findings, words);
    const vision = await detectVision({ page: ctx.canvas, words, findings, docTypes: first.docTypes, enabled, signal, quick: ctx.quick, scene: session });
    if (vision.problems.includes('qr')) notes.add('QR codes and barcodes could not be searched for in this browser, so check them yourself.');
    if (vision.problems.includes('face')) notes.add('Face photos could not be searched for (the face model did not load), so check them yourself.');
    if (vision.problems.includes('plate')) notes.add('Number plates could not be searched for (the plate model did not load), so check them yourself.');
    // A number plate the model found and the text rule read are one plate: keep the model's box.
    const plateBoxes = vision.findings.filter((f) => f.category === 'vehicle_plate' && f.bbox).map((f) => f.bbox!);
    const byId = new Map(words.map((w) => [w.id, w]));
    const kept = plateBoxes.length
      ? findings.filter((f) => {
          if (f.category !== 'vehicle_plate' || !f.wordIds?.length) return true;
          const ws = f.wordIds.map((id) => byId.get(id)).filter((w): w is Word => !!w);
          if (!ws.length) return true;
          const u = unionBox(ws.map((w) => w.bbox));
          return !plateBoxes.some((b) => share(u, b) >= 0.6);
        })
      : findings;
    return { findings: boundTallBoxes([...kept, ...vision.findings], words), words, kind, docTypes: first.docTypes }; // box findings are never merged with word findings
  } finally {
    await session?.close();
  }
}

/**
 * OCR of the pictures placed on a digital page. A picture pasted small holds more detail than the page raster shows (a
 * card photographed sharply, shown two inches wide): when the pictures are clearly sharper, the page is rendered again
 * at up to `config.ocr.regionMaxUpscale` times (within the raster size limit) for reading only, and the word boxes are
 * brought back to the page raster.
 */
async function readRegions(
  page: import('pdfjs-dist').PDFPageProxy,
  canvas: AnyCanvas,
  regions: import('./load/dpi').ImageRegion[],
  scale: number,
  info: { widthPt: number; heightPt: number },
  read: (raster: AnyCanvas, rects: BBox[]) => Promise<RawWord[][]>,
): Promise<RawWord[][]> {
  const pdf = await import('./load/pdf');
  const want = Math.min(config.ocr.regionMaxUpscale, Math.max(...regions.map((r) => r.native)));
  const hiScale = Math.min(scale * want, pdf.safeScale(info.widthPt, info.heightPt, scale * want * 72));
  const k = hiScale / scale;
  if (k < 1.2) return read(canvas, regions);
  const { canvas: hi } = await pdf.renderPage(page, hiScale);
  try {
    return scaleReadings(await read(hi, regions.map((r) => scaleBox(r, k))), 1 / k);
  } finally {
    releaseCanvas(hi);
  }
}

const scaleBox = (b: BBox, f: number): BBox => ({ x: b.x * f, y: b.y * f, w: b.w * f, h: b.h * f });

const scaleReadings = (readings: RawWord[][], f: number): RawWord[][] =>
  readings.map((ws) => ws.map((w) => ({ ...w, bbox: scaleBox(w.bbox, f), ...(w.pageBox ? { pageBox: scaleBox(w.pageBox, f) } : {}) })));

function erase(canvas: AnyCanvas, boxes: BBox[]): void {
  const ctx = context2d(canvas);
  ctx.fillStyle = '#ffffff';
  for (const b of boxes) ctx.fillRect(b.x, b.y, b.w, b.h);
}

/** Areas of the page that still hold ink once everything already readable is erased from a copy of it. */
function findLeftover(canvas: AnyCanvas, erased: BBox[]): BBox[] {
  const copy = createCanvas(canvas.width, canvas.height);
  try {
    const ctx = context2d(copy, { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0);
    erase(copy, erased);
    return inkRegions(ctx.getImageData(0, 0, copy.width, copy.height));
  } finally {
    releaseCanvas(copy);
  }
}

/**
 * OCR of typed annotations and of the leftover ink, from a sharper render (shapes and annotations can be drawn at any
 * size). Annotations are read first, as they may lie over ordinary text; then that text is erased and the rest read.
 */
async function readUncovered(
  page: import('pdfjs-dist').PDFPageProxy,
  scale: number,
  info: { widthPt: number; heightPt: number },
  found: { annotations: BBox[]; leftover: BBox[]; erased: BBox[] },
  read: (raster: AnyCanvas, rects: BBox[]) => Promise<RawWord[][]>,
): Promise<RawWord[][]> {
  const pdf = await import('./load/pdf');
  const up = scale * config.ocr.pdfLeftover.upscale;
  const hiScale = Math.max(scale, Math.min(up, pdf.safeScale(info.widthPt, info.heightPt, up * 72)));
  const k = hiScale / scale;
  const { canvas: hi } = await pdf.renderPage(page, hiScale);
  try {
    const out: RawWord[][] = [];
    if (found.annotations.length) out.push(...(await read(hi, found.annotations.map((b) => scaleBox(b, k)))));
    if (found.leftover.length) {
      erase(hi, [...found.erased, ...found.annotations].map((b) => scaleBox(b, k)));
      out.push(...(await read(hi, found.leftover.map((b) => scaleBox(b, k)))));
    }
    return scaleReadings(out, 1 / k);
  } finally {
    releaseCanvas(hi);
  }
}

/** Boxes of words the page OCR read confidently: the scene search does not read those regions again. */
function coveredBoxes(words: Word[]) {
  return words.filter((w) => (w.conf ?? 100) >= 70 && /[\p{L}\p{N}]{2,}/u.test(w.text)).map((w) => w.bbox);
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
    const { recognizeReadings, setOcrLanguages } = await import('./ocr');
    await setOcrLanguages(settings.languages ?? []);
    const raw = await recognizeReadings(canvas, { progress: (fraction) => onProgress?.({ stage: 'reading', page: 1, pages: 1, fraction }) });
    const { words: ocrWords, readings } = combineReadings(raw.map((r) => wordsFromOcr(r)));
    checkAbort(signal);

    onProgress?.({ stage: 'finding', page: 1, pages: 1 });
    const problems = new Set<string>();
    const detection = await detectPage(
      { canvas, words: ocrWords, readings, settings, signal, allowScene: true, onDetail: (detail, fraction) => onProgress?.({ stage: 'finding', page: 1, pages: 1, detail, fraction }) },
      problems,
    );
    const { findings, words } = detection;
    notes.push(...problems);
    checkAbort(signal);

    onProgress?.({ stage: 'masking', page: 1, pages: 1 });
    source = await new PageKeeper().keep(canvas);
    const outputName = maskedFileName(file.name, ENCODABLE.has(mime) ? mime : 'image/png');
    const doc = new ReviewDocument({ kind: 'image', mime, inputName: file.name, outputName, style: styleOf(settings), pages: [{ words, findings, source, widthPt: 0, heightPt: 0 }] });
    return { kind: 'image', inputName: file.name, outputName, doc, usedOcr: true, notes, docTypes: [detection.docTypes], sceneKind: wantsScene(detection.kind) ? detection.kind : undefined };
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
  const docTypes: DocType[][] = [];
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
        // What the page shows that neither the text layer nor a placed picture accounts for.
        const annotations = wholePage ? [] : await pdf.annotationBoxes(page, transform);
        const erased = [...layerWords.map((w) => erasureBox(w.bbox)), ...regions];
        const leftover = wholePage || regions.length > config.ocr.pdfMaxImageRegions ? [] : findLeftover(canvas, [...erased, ...annotations]);
        let words: Word[];
        let readings: Reading[] | undefined;
        if (wholePage || regions.length || annotations.length || leftover.length) {
          usedOcr = true;
          const { recognizeReadings, recognizeRegions, setOcrLanguages } = await import('./ocr');
          await setOcrLanguages(settings.languages ?? []);
          // Scans and placed pictures are read like photos: several readings (enlarged, sharpened, sideways print), each
          // searched on its own. Long documents get the plain reading only, to keep the time reasonable.
          const enhance = n <= config.ocr.pdfEnhanceMaxPages;
          let ocr: RawWord[][];
          if (wholePage || regions.length > config.ocr.pdfMaxImageRegions) ocr = await recognizeReadings(canvas, { enhance, progress: ocrProgress });
          else {
            ocr = regions.length ? await readRegions(page, canvas, regions, scale, info, (raster, rects) => recognizeRegions(raster, rects, { enhance, progress: ocrProgress })) : [];
            if (annotations.length || leftover.length) {
              ocr.push(
                ...(await readUncovered(page, scale, info, { annotations, leftover, erased }, async (raster, rects) =>
                  rects.length > config.ocr.pdfMaxImageRegions
                    ? recognizeReadings(raster, { enhance: false, progress: ocrProgress })
                    : recognizeRegions(raster, rects, { enhance: false, progress: ocrProgress }),
                )),
              );
            }
          }
          // The text layer (when there is one) is the first reading: OCR words that repeat it map onto its words.
          const layer = groupIntoLines(layerWords);
          const combined = combineReadings([...(layer.length ? [layer] : []), ...ocr.map((r) => wordsFromOcr(r))]);
          words = combined.words;
          readings = combined.readings;
        } else words = groupIntoLines(layerWords);
        checkAbort(signal);

        onProgress?.({ stage: 'finding', page: i, pages: n });
        const detection = await detectPage(
          { canvas, words, readings, settings, signal, mayHaveFaces: scanned || info.images.count > 0, quick: n > 3, onDetail: (detail, fraction) => onProgress?.({ stage: 'finding', page: i, pages: n, detail, fraction }) },
          problems,
        );
        const findings = detection.findings;
        checkAbort(signal);

        onProgress?.({ stage: 'masking', page: i, pages: n });
        docTypes.push(detection.docTypes);
        pages.push({ words, findings, source: await keeper.keep(canvas), widthPt: info.widthPt, heightPt: info.heightPt });
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
    }
    notes.push(...problems);
    const outputName = maskedFileName(file.name, 'application/pdf');
    const review = new ReviewDocument({ kind: 'pdf', mime: 'application/pdf', inputName: file.name, outputName, style: styleOf(settings), pages });
    return { kind: 'pdf', inputName: file.name, outputName, doc: review, usedOcr, notes, docTypes };
  } catch (err) {
    pages.forEach((p) => p.source.dispose());
    throw err;
  } finally {
    await doc.cleanup().catch(() => {});
    await doc.loadingTask.destroy().catch(() => {});
  }
}
