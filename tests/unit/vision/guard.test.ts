import { describe, expect, it, vi } from 'vitest';
import { blockOffOriginFetch, isOffOrigin, resetGuardForTests } from '../../../src/core/detect/vision/guard';

describe('off-origin fetch guard (MediaPipe reports usage to another site)', () => {
  const origin = 'https://maskmango.example';
  it('knows which URLs leave the app', () => {
    expect(isOffOrigin('https://odml.pa.googleapis.com/v1/log', origin)).toBe(true);
    expect(isOffOrigin('https://cdn.jsdelivr.net/npm/zxing-wasm/zxing_reader.wasm', origin)).toBe(true);
    expect(isOffOrigin('http://maskmango.example/vision/x.wasm', origin)).toBe(true); // other scheme = other origin
    expect(isOffOrigin('/vision/zxing_reader.wasm', origin)).toBe(false);
    expect(isOffOrigin('https://maskmango.example/vision/x.wasm', origin)).toBe(false);
    expect(isOffOrigin('blob:https://maskmango.example/1234', origin)).toBe(false);
    expect(isOffOrigin('data:text/plain;base64,AA==', origin)).toBe(false);
    expect(isOffOrigin('https://[bad', origin)).toBe(true);
  });

  it('refuses other origins, passes the app\'s own, and installs only once', async () => {
    resetGuardForTests();
    const real = vi.fn(async () => new Response('ok'));
    const target = { fetch: real as unknown as typeof fetch, location: { origin } };
    expect(blockOffOriginFetch(target)).toBe(true);
    expect(blockOffOriginFetch(target)).toBe(false);
    await expect(target.fetch('https://odml.pa.googleapis.com/log', { method: 'POST', body: 'x' })).rejects.toThrow(/does not contact other sites/);
    await expect(target.fetch(new Request('https://example.org/'))).rejects.toThrow();
    expect(real).not.toHaveBeenCalled();
    await expect((await target.fetch('/vision/blaze_face_short_range.tflite')).text()).resolves.toBe('ok');
    await target.fetch(new URL('/vision/vision_wasm_internal.wasm', origin));
    expect(real).toHaveBeenCalledTimes(2);
    resetGuardForTests();
  });
});
