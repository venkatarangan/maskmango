// Image loading: decode (respecting EXIF orientation) onto a full-resolution canvas.
import { config } from '../../config';
import { createCanvas, context2d, type AnyCanvas } from '../canvas';
import { UserError } from './errors';

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode(); // <img> applies EXIF orientation by default in current browsers
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Draws the image on a canvas at full resolution, scaled down only if it would exceed the pixel limit. */
export async function loadImage(file: Blob): Promise<{ canvas: AnyCanvas; scaledDown: boolean }> {
  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await decode(file);
  } catch {
    throw new UserError('This image could not be opened. It may be damaged or in a format this browser cannot read.');
  }
  const w = 'naturalWidth' in source ? source.naturalWidth : source.width;
  const h = 'naturalHeight' in source ? source.naturalHeight : source.height;
  const limit = config.limits.maxRasterPixels;
  const shrink = w * h > limit ? Math.sqrt(limit / (w * h)) : 1;
  const canvas = createCanvas(w * shrink, h * shrink);
  context2d(canvas).drawImage(source, 0, 0, canvas.width, canvas.height);
  if ('close' in source) source.close();
  return { canvas, scaledDown: shrink < 1 };
}
