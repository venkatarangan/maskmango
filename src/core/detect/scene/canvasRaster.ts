// The browser's Raster: windows and straightened lines are drawn from a canvas or bitmap with the canvas's
// own smoothing (fast, native), then read back as RGBA.
import { context2d, createCanvas, type AnyCanvas, type Ctx2D } from '../../canvas';
import { straightenTransform } from './geometry';
import type { Pixels, Raster } from './raster';

export type RasterSource = AnyCanvas | ImageBitmap;

export function canvasRaster(source: RasterSource): Raster {
  const width = source.width;
  const height = source.height;
  // One scratch surface, reused while the size stays the same (tiles are all the same size).
  let scratch: AnyCanvas | null = null;
  let ctx: Ctx2D | null = null;
  const surface = (w: number, h: number): Ctx2D => {
    if (!scratch || !ctx || scratch.width !== w || scratch.height !== h) {
      scratch = createCanvas(w, h);
      ctx = context2d(scratch, { willReadFrequently: true });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return ctx;
  };
  const read = (c: Ctx2D, w: number, h: number): Pixels => {
    const img = c.getImageData(0, 0, w, h);
    return { data: img.data, width: w, height: h };
  };
  return {
    width,
    height,
    crop(src, outW, outH) {
      const c = surface(outW, outH);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.fillStyle = '#727272'; // edges outside the page read as neutral grey
      c.fillRect(0, 0, outW, outH);
      const sx = Math.max(0, src.x);
      const sy = Math.max(0, src.y);
      const sw = Math.min(width, src.x + src.w) - sx;
      const sh = Math.min(height, src.y + src.h) - sy;
      if (sw > 0 && sh > 0) c.drawImage(source as CanvasImageSource, sx, sy, sw, sh, ((sx - src.x) * outW) / src.w, ((sy - src.y) * outH) / src.h, (sw * outW) / src.w, (sh * outH) / src.h);
      return read(c, outW, outH);
    },
    straighten(rect, outW, outH) {
      const c = surface(outW, outH);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, outW, outH);
      const m = straightenTransform(rect, outW, outH);
      c.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      c.drawImage(source as CanvasImageSource, 0, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      return read(c, outW, outH);
    },
  };
}
