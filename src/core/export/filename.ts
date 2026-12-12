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

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** "masked-4kq9z2ma.pdf": nothing of the original name, with the extension `maskedName` has. */
export function randomFileName(maskedName: string): string {
  const ext = maskedName.slice(maskedName.lastIndexOf('.') + 1);
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => ALPHABET[n % ALPHABET.length]).join('');
  return `masked-${id}.${ext}`;
}
