// A processed file under review: the held page rasters, the words found on each page, the review model
// (which masks are on) and the export. The masked file is always built from the original pixels and the
// current state, never from an earlier preview.
import { canvasToBlob, context2d, createCanvas, releaseCanvas } from '../canvas';
import type { Word } from '../detect/types';
import { exportImage } from '../export/image';
import { buildPdf, type PdfPage } from '../export/pdf';
import { config } from '../../config';
import { redactRects, type IntRect, type RedactStyle } from '../redact';
import { drawLabels, type Label } from '../redact/labels';
import { CancelledError } from '../load/errors';
import { ReviewModel, type ReviewItem } from './model';
import type { HeldPage } from './pages';
import { pageRects, type ItemRect } from './rects';
import type { Finding } from '../detect/types';

export interface ReviewPageInit {
  words: Word[];
  findings: Finding[];
  source: HeldPage;
  /** Page size in PDF points (1/72 inch); unused for images. */
  widthPt: number;
  heightPt: number;
}

export interface ReviewDocumentInit {
  kind: 'image' | 'pdf';
  mime: string;
  inputName: string;
  outputName: string;
  style: RedactStyle;
  pages: ReviewPageInit[];
}

/** A build that was overtaken by an edit; its file is not used. */
export class SupersededError extends Error {
  constructor() {
    super('superseded');
    this.name = 'SupersededError';
  }
}

interface BuiltEntry {
  version: number;
  promise: Promise<Blob>;
  /** Set once the build has finished. */
  blob: Blob | null;
}

export class ReviewDocument {
  readonly kind: 'image' | 'pdf';
  readonly mime: string;
  readonly inputName: string;
  readonly outputName: string;
  readonly style: RedactStyle;
  readonly model: ReviewModel;
  readonly pages: ReviewPageInit[];
  private built: BuiltEntry | null = null;
  private disposed = false;

  constructor(init: ReviewDocumentInit) {
    this.kind = init.kind;
    this.mime = init.mime;
    this.inputName = init.inputName;
    this.outputName = init.outputName;
    this.style = init.style;
    this.pages = init.pages;
    this.model = new ReviewModel(
      init.pages.map((p) => ({ width: p.source.width, height: p.source.height })),
      init.pages.map((p) => p.findings),
    );
  }

  get pageCount(): number {
    return this.pages.length;
  }

  size(page: number): { width: number; height: number } {
    const s = this.pages[page].source;
    return { width: s.width, height: s.height };
  }

  /** Rects of every item on a page (masked or not), with their padding, in raster pixels. */
  rects(page: number): ItemRect[] {
    return pageRects(this.model.items(page), this.pages[page].words, this.style, this.size(page));
  }

  /** The rects that are masked in the output. */
  maskedRects(page: number): IntRect[] {
    return this.rects(page)
      .filter((r) => r.enabled)
      .map((r) => r.rect);
  }

  /** The labels of a page's masks that are on: each on the largest rect of its item. */
  labels(page: number): Label[] {
    const texts = new Map(this.model.items(page).flatMap((i) => (i.enabled && i.label ? [[i.id, i.label] as const] : [])));
    if (!texts.size) return [];
    const largest = new Map<number, IntRect>();
    for (const { itemId, rect } of this.rects(page)) {
      const held = largest.get(itemId);
      if (texts.has(itemId) && (!held || rect.w * rect.h > held.w * held.h)) largest.set(itemId, rect);
    }
    return [...largest].map(([id, rect]) => ({ rect, text: texts.get(id)! }));
  }

  /** Draws one page, masked as in the file (fill and noise) or untouched, on a canvas of its own size. */
  async renderFull(page: number, masked = true, rects: IntRect[] = masked ? this.maskedRects(page) : [], labels: Label[] = masked ? this.labels(page) : []): Promise<ReturnType<typeof createCanvas>> {
    const { bitmap, release } = await this.pages[page].source.get();
    try {
      const canvas = createCanvas(bitmap.width, bitmap.height);
      context2d(canvas).drawImage(bitmap, 0, 0);
      if (rects.length) redactRects(canvas, rects, this.style);
      if (labels.length) drawLabels(context2d(canvas) as CanvasRenderingContext2D, labels);
      return canvas;
    } finally {
      release();
    }
  }

  /** The output file if one for the current state is already built, else null (so a click can use it at once). */
  readyOutput(): Blob | null {
    return this.built && this.built.version === this.model.version ? this.built.blob : null;
  }

  /**
   * The output file for the CURRENT state (same format as the input). A file built for an older state is
   * never returned: if an edit lands while it is being written, it is dropped and the file is built
   * again, until the one delivered matches the state at that moment. `onRetry` is told each time that
   * happens. Only one build runs at a time; a build that falls behind stops at the next page.
   * The result is remembered until the state changes, so Download right after a background build is instant.
   */
  async buildOutput(onRetry?: () => void): Promise<Blob> {
    for (;;) {
      if (this.disposed) throw new CancelledError();
      const version = this.model.version;
      try {
        const blob = await this.entryFor(version).promise;
        if (this.model.version === version && !this.disposed) return blob;
      } catch (err) {
        if (!(err instanceof SupersededError)) throw err;
      }
      onRetry?.();
    }
  }

  /**
   * Builds the file for the current state once, without following later edits (the background build uses
   * this, so a stream of edits does not start a build per edit). True when the file is still current.
   */
  async prepare(): Promise<boolean> {
    const version = this.model.version;
    try {
      await this.entryFor(version).promise;
    } catch (err) {
      if (err instanceof SupersededError) return false;
      throw err;
    }
    return this.model.version === version && !this.disposed;
  }

  /** Is this blob the output for the state right now? */
  isCurrent(blob: Blob): boolean {
    return !this.disposed && this.built?.version === this.model.version && this.built.blob === blob;
  }

  private entryFor(version: number): BuiltEntry {
    return this.built && this.built.version === version ? this.built : this.start(version);
  }

  private start(version: number): BuiltEntry {
    // The state is read once, up front: edits made while the file is being written go into the next one.
    const rects = this.pages.map((_, i) => this.maskedRects(i));
    const labels = this.pages.map((_, i) => this.labels(i));
    const previous = this.built?.promise;
    const entry: BuiltEntry = { version, blob: null, promise: Promise.resolve(null as unknown as Blob) };
    entry.promise = (async () => {
      await previous?.catch(() => {}); // one build in flight at most
      const stale = () => this.disposed || this.model.version !== version;
      if (stale()) throw new SupersededError();
      const blob = await this.build(rects, stale, labels);
      entry.blob = blob;
      return blob;
    })();
    entry.promise.catch(() => {
      if (this.built === entry) this.built = null;
    });
    this.built = entry;
    return entry;
  }

  private async build(rects: IntRect[][], stale: () => boolean, labels: Label[][]): Promise<Blob> {
    if (this.kind === 'image') {
      const canvas = await this.renderFull(0, true, rects[0], labels[0]);
      try {
        if (stale()) throw new SupersededError();
        return await exportImage(canvas, this.mime);
      } finally {
        releaseCanvas(canvas);
      }
    }
    const pdfPages: PdfPage[] = [];
    for (let i = 0; i < this.pages.length; i++) {
      if (stale()) throw new SupersededError();
      const canvas = await this.renderFull(i, true, rects[i], labels[i]);
      try {
        const jpeg = await canvasToBlob(canvas, 'image/jpeg', config.output.pdf.jpegQuality);
        pdfPages.push({ jpeg: new Uint8Array(await jpeg.arrayBuffer()), widthPt: this.pages[i].widthPt, heightPt: this.pages[i].heightPt });
      } finally {
        releaseCanvas(canvas);
      }
    }
    if (stale()) throw new SupersededError();
    return buildPdf(pdfPages);
  }

  /** Rects of one item (even one that no longer exists in the model), as drawn on the page. */
  itemRects(page: number, item: ReviewItem): IntRect[] {
    return pageRects([item], this.pages[page].words, this.style, this.size(page)).map((r) => r.rect);
  }

  /** Frees the held pages. The document cannot be used afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.built = null;
    for (const p of this.pages) p.source.dispose();
  }
}
