import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseBarcodeEngine, decideVision, nativeBarcodeFormats, probeCapabilities, probeVision, resetVisionProbe } from '../../src/core/capabilities';
import { config } from '../../src/config';

const ALL = ['qr_code', 'data_matrix', 'pdf417', 'aztec', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'ean_13', 'ean_8', 'upc_a', 'upc_e'];

afterEach(() => {
  vi.unstubAllGlobals();
  resetVisionProbe();
});

describe('barcode engine choice', () => {
  it('uses the browser\'s own reader when it reads every format we need', () => {
    expect(chooseBarcodeEngine(ALL)).toBe('native');
  });
  it('uses the downloaded reader when the browser has none', () => {
    expect(chooseBarcodeEngine(null)).toBe('wasm');
  });
  it('uses the downloaded reader when a needed format is missing (Chrome on some systems reads QR only)', () => {
    expect(chooseBarcodeEngine(['qr_code'])).toBe('wasm');
    expect(chooseBarcodeEngine(ALL.filter((f) => f !== 'pdf417'))).toBe('wasm');
  });
  it('does not need the rarely used formats to go native', () => {
    expect(chooseBarcodeEngine(ALL.filter((f) => !['itf', 'codabar', 'code_93'].includes(f)))).toBe('native');
  });
  it('every required format is one the native reader can be asked for', () => {
    for (const f of config.vision.barcode.nativeRequired) expect(config.vision.barcode.nativeFormats).toContain(f);
  });
  it('the downloaded reader reads everything the native one does, plus the two small QR variants', () => {
    const { nativeFormats, zxingFormats } = config.vision.barcode;
    expect(zxingFormats).toHaveLength(nativeFormats.length + 2);
    expect(zxingFormats).toEqual(expect.arrayContaining(['MicroQRCode', 'RMQRCode']));
  });
});

describe('native format probe', () => {
  it('is null without BarcodeDetector, or when asking fails', async () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    expect(await nativeBarcodeFormats()).toBeNull();
    vi.stubGlobal('BarcodeDetector', { getSupportedFormats: () => Promise.reject(new Error('no')) });
    expect(await nativeBarcodeFormats()).toBeNull();
    vi.stubGlobal('BarcodeDetector', {});
    expect(await nativeBarcodeFormats()).toBeNull();
  });
  it('lists what the browser says', async () => {
    vi.stubGlobal('BarcodeDetector', { getSupportedFormats: async () => ['qr_code'] });
    expect(await nativeBarcodeFormats()).toEqual(['qr_code']);
  });
});

describe('what the Settings badges say', () => {
  const env = { nativeFormats: null, wasm: true, simd: true, canvas: true };
  it('QR: built in, downloaded, or unavailable', () => {
    expect(decideVision({ ...env, nativeFormats: ALL }).qr).toBe('builtin');
    expect(decideVision(env).qr).toBe('downloaded');
    expect(decideVision({ ...env, wasm: false }).qr).toBe('unavailable');
    expect(decideVision({ ...env, wasm: false, nativeFormats: ALL }).qr).toBe('builtin');
  });
  it('faces: ready with WebAssembly SIMD and a canvas, otherwise unsupported (and hidden)', () => {
    expect(decideVision(env).face).toBe('ready');
    expect(decideVision({ ...env, simd: false }).face).toBe('unsupported');
    expect(decideVision({ ...env, wasm: false, simd: false }).face).toBe('unsupported');
    expect(decideVision({ ...env, canvas: false }).face).toBe('unsupported');
  });
  it('probeVision runs once and caches', async () => {
    vi.stubGlobal('BarcodeDetector', { getSupportedFormats: async () => ALL });
    const first = await probeVision();
    expect(first.qr).toBe('builtin');
    vi.stubGlobal('BarcodeDetector', undefined);
    expect(await probeVision()).toBe(first);
  });
});

describe('device capabilities', () => {
  it('reads what the browser exposes', () => {
    vi.stubGlobal('navigator', { deviceMemory: 8, connection: { saveData: true }, gpu: {} });
    vi.stubGlobal('BarcodeDetector', class {});
    const c = probeCapabilities();
    expect(c).toMatchObject({ deviceMemoryGB: 8, saveData: true, webgpu: true, barcodeDetector: true, languageModel: false });
  });
});
