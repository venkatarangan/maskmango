// What the scene detectors need from an image: a window of it, resampled to a chosen size, as RGBA pixels.
// The browser implements it with canvases (canvasRaster, in canvasRaster.ts); Node tests and tuning probes
// implement it with sharp or plain arrays. Keeping this seam is what lets the decoders be unit-tested.
import type { BBox } from '../types';
import { invertPoint, straightenTransform, type RotRect } from './geometry';

export interface Pixels {
  data: Uint8ClampedArray; // RGBA
  width: number;
  height: number;
}

export interface Raster {
  width: number;
  height: number;
  /** The window `src` of the image resampled to `outW` x `outH` (bilinear or better). */
  crop(src: BBox, outW: number, outH: number): Pixels;
  /** The rotated rectangle `rect` straightened into an upright `outW` x `outH` picture (text deskewed). */
  straighten(rect: RotRect, outW: number, outH: number): Pixels;
}

/**
 * An in-memory raster over RGBA pixels (tests, Node probes). Resampling averages a small grid of bilinear
 * samples over each output pixel's footprint, which approximates the canvas's high-quality smoothing.
 */
export function arrayRaster(width: number, height: number, rgba: Uint8ClampedArray | Uint8Array): Raster {
  const px = (x: number, y: number, c: number) => rgba[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4 + c];
  const bilinear = (fx: number, fy: number, c: number) => {
    const x0 = Math.floor(fx - 0.5);
    const y0 = Math.floor(fy - 0.5);
    const tx = fx - 0.5 - x0;
    const ty = fy - 0.5 - y0;
    return (px(x0, y0, c) * (1 - tx) + px(x0 + 1, y0, c) * tx) * (1 - ty) + (px(x0, y0 + 1, c) * (1 - tx) + px(x0 + 1, y0 + 1, c) * tx) * ty;
  };
  return {
    width,
    height,
    straighten(rect, outW, outH) {
      const m = straightenTransform(rect, outW, outH);
      const data = new Uint8ClampedArray(outW * outH * 4);
      const nx = Math.min(4, Math.max(1, Math.round(rect.w / outW)));
      const ny = Math.min(4, Math.max(1, Math.round(rect.h / outH)));
      for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
          const d = (y * outW + x) * 4;
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let j = 0; j < ny; j++) {
              for (let i = 0; i < nx; i++) {
                const p = invertPoint(m, { x: x + (i + 0.5) / nx, y: y + (j + 0.5) / ny });
                sum += bilinear(p.x, p.y, c);
              }
            }
            data[d + c] = sum / (nx * ny);
          }
          data[d + 3] = 255;
        }
      }
      return { data, width: outW, height: outH };
    },
    crop(src, outW, outH) {
      const data = new Uint8ClampedArray(outW * outH * 4);
      const sx = src.w / outW;
      const sy = src.h / outH;
      const nx = Math.min(6, Math.max(1, Math.round(sx)));
      const ny = Math.min(6, Math.max(1, Math.round(sy)));
      for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
          const d = (y * outW + x) * 4;
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let j = 0; j < ny; j++) {
              for (let i = 0; i < nx; i++) sum += bilinear(src.x + (x + (i + 0.5) / nx) * sx, src.y + (y + (j + 0.5) / ny) * sy, c);
            }
            data[d + c] = sum / (nx * ny);
          }
          data[d + 3] = 255;
        }
      }
      return { data, width: outW, height: outH };
    },
  };
}

/** A float32 tensor as a model reads or returns it. */
export interface TensorData {
  data: Float32Array;
  dims: number[];
}

/** One loaded model: feed named tensors, get named tensors. onnxruntime-web, onnxruntime-node and test fakes all fit. */
export interface Model {
  run(feeds: Record<string, TensorData>): Promise<Record<string, TensorData>>;
}
