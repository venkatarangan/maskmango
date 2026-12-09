// Keeps each page's original raster until "Start over" so the masked version can be redrawn from it
// whenever a mask changes. Bitmaps are raw pixels, so a long document is kept as lossless PNGs once a
// pixel budget is used up and decoded again when a page is needed (one page at a time).
import { config } from '../../config';
import { canvasToBlob, type AnyCanvas } from '../canvas';

export interface HeldPage {
  width: number;
  height: number;
  /** The page's pixels. Call `release` when done (it frees a decoded copy, and does nothing for a kept one). */
  get(): Promise<{ bitmap: ImageBitmap; release: () => void }>;
  dispose(): void;
}

class KeptBitmap implements HeldPage {
  constructor(
    private bitmap: ImageBitmap | null,
    readonly width: number,
    readonly height: number,
  ) {}
  async get() {
    if (!this.bitmap) throw new Error('This page has been released.');
    return { bitmap: this.bitmap, release: () => {} };
  }
  dispose() {
    this.bitmap?.close();
    this.bitmap = null;
  }
}

class StoredPng implements HeldPage {
  constructor(
    private blob: Blob | null,
    readonly width: number,
    readonly height: number,
  ) {}
  async get() {
    if (!this.blob) throw new Error('This page has been released.');
    const bitmap = await createImageBitmap(this.blob);
    return { bitmap, release: () => bitmap.close() };
  }
  dispose() {
    this.blob = null;
  }
}

/** Remembers canvases as pages, within a total pixel budget. */
export class PageKeeper {
  private used = 0;
  constructor(private readonly budgetPixels = config.review.keepBitmapPixels) {}

  async keep(canvas: AnyCanvas): Promise<HeldPage> {
    const pixels = canvas.width * canvas.height;
    if (this.used + pixels <= this.budgetPixels) {
      this.used += pixels;
      return new KeptBitmap(await createImageBitmap(canvas), canvas.width, canvas.height);
    }
    return new StoredPng(await canvasToBlob(canvas, 'image/png'), canvas.width, canvas.height);
  }
}
