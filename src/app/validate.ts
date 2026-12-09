import { config } from '../config';
import { formatBytes } from './format';

export type FileKind = 'image' | 'pdf';
export type FileCheck = { ok: true; kind: FileKind; mime: string } | { ok: false; message: string };

interface FileLike {
  name: string;
  size: number;
  type: string;
}

/** The MIME type to trust: the browser's, or one derived from the extension when the browser gave none. */
function mimeOf(file: FileLike, limits: typeof config.limits): string {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return (limits.extensions as Record<string, string>)[ext] ?? '';
}

/** Checks type and size against the limits (spec A3). Page count is checked later, once a PDF is open. */
export function validateFile(file: FileLike, limits: typeof config.limits = config.limits): FileCheck {
  const mime = mimeOf(file, limits);
  const kind: FileKind | null = limits.imageTypes.includes(mime) ? 'image' : limits.pdfTypes.includes(mime) ? 'pdf' : null;
  if (!kind) return { ok: false, message: 'This file type is not supported. Use a JPEG, PNG, WebP or PDF file.' };
  if (file.size === 0) return { ok: false, message: 'This file is empty.' };
  if (file.size > limits.maxFileBytes) {
    return { ok: false, message: `This file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.maxFileBytes)}.` };
  }
  return { ok: true, kind, mime };
}
