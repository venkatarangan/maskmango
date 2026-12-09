// A processed file under review: the held page rasters, the words found on each page, the review model
// (which masks are on) and the export. The masked file is always built from the original pixels and the
// current state, never from an earlier preview.
import { canvasToBlob, context2d, createCanvas, releaseCanvas } from '../canvas';
import type { Word } from '../detect/types';
import { exportImage } from '../export/image';
import { buildPdf, type PdfPage } from '../export/pdf';
import { config } from '../../config';
import { redactRects, type IntRect, type RedactStyle } from '../redact';
import { ReviewModel } from './model';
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

export class ReviewDocument {
  readonly kind: 'image' | 'pdf';
  readonly mime: string;
  readonly inputName: string;
  readonly outputName: string;
  readonly style: RedactStyle;
  readonly model: ReviewModel;
  readonly pages: ReviewPageInit[];
  private built: { version: number; promise: Promise<Blob> } | null = null;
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

  /** Draws one page, masked as in the file (fill and noise) or untouched, on a canvas of its own size. */
  async renderFull(page: number, masked = true, rects: IntRect[] = masked ? this.maskedRects(page) : []): Promise<ReturnType<typeof createCanvas>> {
    const { bitmap, release } = await this.pages[page].source.get();
    try {
      const canvas = createCanvas(bitmap.width, bitmap.height);
      context2d(canvas).drawImage(bitmap, 0, 0);
      if (rects.length) redactRects(canvas, rects, this.style);
      return canvas;
    } finally {
      release();
    }
  }

  /**
   * The output file for the current state (same format as the input). The result is remembered until the
   * state changes, so Download straight after a background build is instant.
   */
  buildOutput(): Promise<Blob> {
    const version = this.model.version;
    if (this.built?.version === version) return this.built.promise;
    const promise = this.build();
    this.built = { version, promise };
    promise.catch(() => {
      if (this.built?.promise === promise) this.built = null;
    });
    return promise;
  }

  private async build(): Promise<Blob> {
    // The state is read once, up front: edits made while the file is being written go into the next one.
    const rects = this.pages.map((_, i) => this.maskedRects(i));
    if (this.kind === 'image') {
      const canvas = await this.renderFull(0, true, rects[0]);
      try {
        return await exportImage(canvas, this.mime);
      } finally {
        releaseCanvas(canvas);
      }
    }
    const pdfPages: PdfPage[] = [];
    for (let i = 0; i < this.pages.length; i++) {
      const canvas = await this.renderFull(i, true, rects[i]);
      try {
        const jpeg = await canvasToBlob(canvas, 'image/jpeg', config.output.pdf.jpegQuality);
        pdfPages.push({ jpeg: new Uint8Array(await jpeg.arrayBuffer()), widthPt: this.pages[i].widthPt, heightPt: this.pages[i].heightPt });
      } finally {
        releaseCanvas(canvas);
      }
    }
    return buildPdf(pdfPages);
  }

  /** Frees the held pages. The document cannot be used afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.built = null;
    for (const p of this.pages) p.source.dispose();
  }
}
