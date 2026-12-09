import { config } from '../../config';

const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/**
 * "scan.final.JPG" -> "scan.final-masked.jpg" (folders stripped). The extension follows the output MIME
 * type, keeping ".jpeg" when that is what the original used; without a type the original's is kept.
 */
export function maskedFileName(original: string, mime?: string): string {
  const base = original.split(/[\\/]/).pop() || 'file';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const own = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  let ext = own;
  if (mime) ext = mime === 'image/jpeg' && own === 'jpeg' ? 'jpeg' : (EXT_BY_MIME[mime] ?? own);
  return `${stem}${config.output.suffix}.${ext || 'bin'}`;
}
