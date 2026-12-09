// Same-format image export. Re-encoding from the canvas drops EXIF, GPS and every other metadata block.
import { config } from '../../config';
import { canvasToBlob, type AnyCanvas } from '../canvas';

export const ENCODABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Encodes the redacted canvas as the original's type. PNG is lossless; JPEG and WebP use the configured quality. */
export async function exportImage(canvas: AnyCanvas, mime: string): Promise<Blob> {
  const type = ENCODABLE.has(mime) ? mime : 'image/png';
  const quality = type === 'image/png' ? undefined : config.output.jpegQuality;
  return canvasToBlob(canvas, type, quality);
}
