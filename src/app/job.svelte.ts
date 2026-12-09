// What the page is doing: idle -> working -> done (or back to idle with an error message).
// The heavy modules (pdf.js, Tesseract, pdf-lib) are imported only when a file arrives, so the first
// paint stays small.
import { settings } from './settings.svelte';
import { validateFile } from './validate';
import type { ProcessResult, Progress } from '../core/pipeline';
import { CancelledError, UserError } from '../core/load/errors';

export type Phase = 'idle' | 'working' | 'done';

export const job = $state<{
  phase: Phase;
  fileName: string;
  progress: Progress | null;
  result: ProcessResult | null;
  error: string;
  /** A PDF asked for a password: the dialog is open until `answer` is called. */
  passwordAsk: { wrong: boolean } | null;
}>({ phase: 'idle', fileName: '', progress: null, result: null, error: '', passwordAsk: null });

let controller: AbortController | null = null;
let answerPassword: ((pw: string | null) => void) | null = null;

export function answer(pw: string | null): void {
  answerPassword?.(pw);
  answerPassword = null;
  job.passwordAsk = null;
}

function askPassword(wrong: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    answerPassword = resolve;
    job.passwordAsk = { wrong };
  });
}

/** Checks a file against the limits and, if fine, starts masking it. */
export async function submitFile(file: File): Promise<void> {
  if (job.phase === 'working') return;
  job.error = '';
  const check = validateFile(file);
  if (!check.ok) {
    job.error = check.message;
    return;
  }
  job.result = null;
  job.phase = 'working';
  job.fileName = file.name;
  job.progress = { stage: 'opening', page: 0, pages: 0 };
  controller = new AbortController();
  try {
    const { processFile } = await import('../core/pipeline');
    const result = await processFile(file, check.kind, check.mime, {
      settings: $state.snapshot(settings),
      signal: controller.signal,
      askPassword,
      onProgress: (p) => (job.progress = p),
    });
    job.result = result;
    job.phase = 'done';
  } catch (err) {
    job.phase = 'idle';
    if (!(err instanceof CancelledError)) {
      job.error = err instanceof UserError ? err.message : 'Something went wrong while masking this file. Try again, or try a smaller file.';
      if (!(err instanceof UserError)) console.error(err);
    }
  } finally {
    job.progress = null;
    controller = null;
    answer(null);
  }
}

export function cancel(): void {
  controller?.abort();
}

/** Back to the start. The result's object URLs are revoked by the result view as it unmounts. */
export function startOver(): void {
  cancel();
  job.result = null;
  job.error = '';
  job.fileName = '';
  job.phase = 'idle';
  // Free the OCR engine too: its WASM heap still holds the last image it read.
  void import('../core/ocr').then((m) => m.disposeOcr()).catch(() => {});
  // ...and the face detector's (its WebAssembly heap is large). It starts again when the next page needs it.
  void import('../core/detect/vision/faces').then((m) => m.disposeFaces()).catch(() => {});
}
