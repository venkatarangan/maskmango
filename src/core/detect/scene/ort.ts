// onnxruntime-web, single-threaded and not proxied: GitHub Pages cannot send the COOP/COEP headers
// SharedArrayBuffer needs, so there are no threads and no helper worker. The WebAssembly binary is served from
// our own origin (/vision/ort/, copied by scripts/copy-assets.mjs) and fetched only when a photo is searched.
// Models are downloaded as bytes from /vision/ too; the service worker keeps them for offline use.
import type { Model, TensorData } from './raster';

type Ort = typeof import('onnxruntime-web/wasm');

let ort: Promise<Ort> | null = null;

const base = () => (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');

async function runtime(): Promise<Ort> {
  ort ??= (async () => {
    const lib = await import('onnxruntime-web/wasm');
    lib.env.wasm.numThreads = 1;
    lib.env.wasm.proxy = false;
    lib.env.wasm.wasmPaths = `${base()}/vision/ort/`;
    return lib;
  })();
  ort.catch(() => (ort = null));
  return ort;
}

/** Downloads a model from our origin and opens it. */
export async function loadModel(path: string): Promise<Model & { release(): Promise<void> }> {
  const lib = await runtime();
  const res = await fetch(`${base()}${path}`);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const session = await lib.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return {
    async run(feeds) {
      const inputs: Record<string, InstanceType<Ort['Tensor']>> = {};
      for (const [name, t] of Object.entries(feeds)) inputs[name] = new lib.Tensor('float32', t.data, t.dims);
      const out = await session.run(inputs);
      const result: Record<string, TensorData> = {};
      for (const name of session.outputNames) {
        const t = out[name];
        result[name] = { data: t.data as Float32Array, dims: [...t.dims] };
      }
      return result;
    },
    release: () => session.release(),
  };
}
