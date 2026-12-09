// The scene worker: holds the page as a bitmap and runs the scene engine (faces, plates, small text) off the
// main thread, so the page keeps painting during the 10-30 seconds a big photo takes. One request at a time;
// stopping a search means terminating the worker (see client.ts).
/// <reference lib="webworker" />
import { canvasRaster } from './canvasRaster';
import { SceneEngine, type SceneProgress } from './engine';
import type { Raster } from './raster';
import type { BBox } from '../types';

export type SceneRequest =
  | { id: number; op: 'open'; bitmap: ImageBitmap }
  | { id: number; op: 'faces' }
  | { id: number; op: 'plates' }
  | { id: number; op: 'text'; covered: BBox[] }
  | { id: number; op: 'close' };

export type SceneResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string } | { id: number; progress: SceneProgress };

let bitmap: ImageBitmap | null = null;
let raster: Raster | null = null;
let current = 0;
const engine = new SceneEngine((p) => (self as DedicatedWorkerGlobalScope).postMessage({ id: current, progress: p } satisfies SceneResponse));

self.onmessage = async (e: MessageEvent<SceneRequest>) => {
  const m = e.data;
  current = m.id;
  const reply = (r: SceneResponse) => (self as DedicatedWorkerGlobalScope).postMessage(r);
  try {
    if (m.op === 'open') {
      bitmap?.close();
      bitmap = m.bitmap;
      raster = canvasRaster(bitmap);
      reply({ id: m.id, ok: true, result: null });
    } else if (m.op === 'close') {
      bitmap?.close();
      bitmap = null;
      raster = null;
      reply({ id: m.id, ok: true, result: null });
    } else {
      if (!raster) throw new Error('No picture is open.');
      const result = m.op === 'faces' ? await engine.faces(raster) : m.op === 'plates' ? await engine.plates(raster) : await engine.text(raster, m.covered);
      reply({ id: m.id, ok: true, result });
    }
  } catch (err) {
    reply({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
