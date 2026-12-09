// What this device and browser can do (spec B3). Cheap synchronous signals first; the vision probe is async
// (BarcodeDetector.getSupportedFormats, WebAssembly SIMD) and cached. Phase 4 adds LanguageModel.availability(),
// the WebGPU adapter and the storage estimate.
import { simd } from 'wasm-feature-detect';
import { config } from '../config';

export interface Capabilities {
  languageModel: boolean; // Chrome built-in Prompt API (Gemini Nano)
  webgpu: boolean;
  barcodeDetector: boolean;
  deviceMemoryGB: number | null; // null where the browser does not expose it
  saveData: boolean;
}

export function probeCapabilities(): Capabilities {
  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }) | undefined;
  return {
    languageModel: 'LanguageModel' in globalThis,
    webgpu: !!nav && 'gpu' in nav,
    barcodeDetector: 'BarcodeDetector' in globalThis,
    deviceMemoryGB: nav?.deviceMemory ?? null,
    saveData: nav?.connection?.saveData === true,
  };
}

export type BarcodeEngine = 'native' | 'wasm';

/** Native when it reads every format we need, else the wasm reader. Pure, so it is unit-tested. */
export function chooseBarcodeEngine(nativeFormats: string[] | null): BarcodeEngine {
  if (!nativeFormats) return 'wasm';
  return config.vision.barcode.nativeRequired.every((f) => nativeFormats.includes(f)) ? 'native' : 'wasm';
}

/** The formats the browser's BarcodeDetector reads, or null when it has none. */
export async function nativeBarcodeFormats(): Promise<string[] | null> {
  const BD = (globalThis as { BarcodeDetector?: { getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!BD || typeof BD.getSupportedFormats !== 'function') return null;
  try {
    return await BD.getSupportedFormats();
  } catch {
    return null;
  }
}

export interface VisionCapabilities {
  /** QR and barcode reading: built into the browser, a downloaded reader (zxing-wasm), or not possible here. */
  qr: 'builtin' | 'downloaded' | 'unavailable';
  /** Photo search (faces, plates, small text) runs ONNX Runtime Web: WebAssembly with SIMD, and canvas drawing. */
  face: 'ready' | 'unsupported';
}

export interface VisionEnv {
  nativeFormats: string[] | null;
  wasm: boolean;
  simd: boolean;
  canvas: boolean;
}

/** Pure decision from what the browser reports. */
export function decideVision(env: VisionEnv): VisionCapabilities {
  const engine = chooseBarcodeEngine(env.nativeFormats);
  return {
    qr: engine === 'native' ? 'builtin' : env.wasm ? 'downloaded' : 'unavailable',
    face: env.wasm && env.simd && env.canvas ? 'ready' : 'unsupported',
  };
}

let vision: Promise<VisionCapabilities> | null = null;

/** Probes the browser once (cached). */
export function probeVision(): Promise<VisionCapabilities> {
  vision ??= (async () => {
    const wasm = typeof WebAssembly === 'object';
    return decideVision({
      nativeFormats: await nativeBarcodeFormats(),
      wasm,
      simd: wasm ? await simd().catch(() => false) : false,
      canvas: typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined',
    });
  })();
  return vision;
}

/** For tests. */
export function resetVisionProbe(): void {
  vision = null;
}
