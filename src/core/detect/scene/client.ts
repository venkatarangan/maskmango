// The page's side of the scene engine: a session over one page raster. It uses the scene worker where the
// browser has Worker and OffscreenCanvas, and runs the engine on the main thread otherwise (slower to the eye:
// it yields between tiles but the page stutters). Stopping a search terminates the worker.
import type { AnyCanvas } from '../../canvas';
import { CancelledError } from '../../load/errors';
import type { BBox } from '../types';
import type { FoundFace } from './faceScan';
import type { SceneProgress, SceneWord } from './engine';
import type { SceneRequest, SceneResponse } from './scene.worker';

export interface SceneSession {
  faces(): Promise<FoundFace[]>;
  plates(): Promise<BBox[]>;
  /** Words of small text; `covered` are boxes of words the page OCR already read. */
  text(covered: BBox[]): Promise<SceneWord[]>;
  close(): Promise<void>;
}

export interface SceneOptions {
  signal?: AbortSignal;
  onProgress?: (p: SceneProgress) => void;
}

type Body<T = SceneRequest> = T extends unknown ? Omit<T, 'id'> : never;

let worker: Worker | null = null;
let nextId = 1;

const canWork = () => typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';

function getWorker(): Worker {
  worker ??= new Worker(new URL('./scene.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

/** Frees the worker (and the model memory in it). The next search starts a new one. */
export function disposeScene(): void {
  worker?.terminate();
  worker = null;
  inThread?.then((e) => e.release()).catch(() => {});
  inThread = null;
}

function call<T>(w: Worker, req: Body, opts: SceneOptions, transfer: Transferable[] = []): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const done = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      opts.signal?.removeEventListener('abort', onAbort);
    };
    const onMessage = (e: MessageEvent<SceneResponse>) => {
      const m = e.data;
      if (m.id !== id) return;
      if ('progress' in m) return opts.onProgress?.(m.progress);
      done();
      if (m.ok) resolve(m.result as T);
      else reject(new Error(m.error));
    };
    const onError = (e: ErrorEvent) => {
      done();
      disposeScene();
      reject(new Error(e.message || 'The photo search stopped unexpectedly.'));
    };
    const onAbort = () => {
      done();
      disposeScene(); // a running search cannot be interrupted any other way
      reject(new CancelledError());
    };
    if (opts.signal?.aborted) return onAbort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ ...req, id } as SceneRequest, transfer);
  });
}

let inThread: Promise<import('./engine').SceneEngine> | null = null;
let threadSignal: AbortSignal | undefined;
let threadProgress: ((p: SceneProgress) => void) | undefined;

export async function openScene(page: AnyCanvas, opts: SceneOptions = {}): Promise<SceneSession> {
  if (canWork()) {
    const w = getWorker();
    const bitmap = await createImageBitmap(page as ImageBitmap | HTMLCanvasElement | OffscreenCanvas);
    await call(w, { op: 'open', bitmap }, opts, [bitmap]);
    return {
      faces: () => call<FoundFace[]>(w, { op: 'faces' }, opts),
      plates: () => call<BBox[]>(w, { op: 'plates' }, opts),
      text: (covered) => call<SceneWord[]>(w, { op: 'text', covered }, opts),
      close: async () => {
        if (worker === w) await call(w, { op: 'close' }, {}).catch(() => {});
      },
    };
  }
  // No worker: same engine on this thread.
  const { SceneEngine } = await import('./engine');
  const { canvasRaster } = await import('./canvasRaster');
  threadSignal = opts.signal;
  threadProgress = opts.onProgress;
  inThread ??= Promise.resolve(new SceneEngine((p) => threadProgress?.(p), () => threadSignal?.aborted === true));
  const engine = await inThread;
  const raster = canvasRaster(page);
  const guard = <T>(v: Promise<T>) => v.then((r) => (threadSignal?.aborted ? Promise.reject(new CancelledError()) : r));
  return {
    faces: () => guard(engine.faces(raster)),
    plates: () => guard(engine.plates(raster)),
    text: (covered) => guard(engine.text(raster, covered)),
    close: async () => {},
  };
}
