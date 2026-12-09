// What this device and browser can do (spec B3). Phase 0 reads the cheap synchronous signals only;
// Phase 4 adds LanguageModel.availability(), the WebGPU adapter and the storage estimate.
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
