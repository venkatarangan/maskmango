import { describe, expect, it } from 'vitest';
import { decodePlates, mergePlates, padPlate, plateInput, plausiblePlate, scanPlates } from '../../../src/core/detect/scene/plates';
import { arrayRaster, type Model } from '../../../src/core/detect/scene/raster';

describe('plate model output', () => {
  it('reads centre boxes above the score as corner boxes, relative to the picture', () => {
    const scores = new Float32Array([0.9, 0.2, 0.6]);
    const boxes = new Float32Array([0.5, 0.5, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 0.25, 0.75, 0.1, 0.05]);
    const found = decodePlates({ scores: { data: scores, dims: [1, 3, 1] }, boxes: { data: boxes, dims: [1, 3, 4] } }, 0.45);
    expect(found).toHaveLength(2);
    expect(found[0].box.x).toBeCloseTo(0.4);
    expect(found[0].box.y).toBeCloseTo(0.45);
    expect(found[0].box.w).toBeCloseTo(0.2);
    expect(found[1].score).toBeCloseTo(0.6);
    expect(() => decodePlates({}, 0.5)).toThrow(/Unexpected/);
  });
  it('input is planar RGB in 0..1', () => {
    const t = plateInput({ data: new Uint8ClampedArray([255, 0, 51, 255]), width: 1, height: 1 });
    expect(t.dims).toEqual([1, 3, 1, 1]);
    expect(Array.from(t.data)).toEqual([1, 0, 0.2].map((v) => Math.fround(v)));
  });
});

describe('plate boxes', () => {
  const page = { width: 1000, height: 800 };
  it('merge across tiles and scales', () => {
    const m = mergePlates([
      { box: { x: 100, y: 100, w: 100, h: 30 }, score: 0.7, level: 0 },
      { box: { x: 104, y: 102, w: 100, h: 30 }, score: 0.9, level: 1 },
      { box: { x: 600, y: 500, w: 100, h: 30 }, score: 0.6, level: 0 },
    ]);
    expect(m).toHaveLength(2);
    expect(m[0].score).toBe(0.9);
    expect(m[0].votes).toBe(2);
  });
  it('plausible ones are wider than tall and not huge', () => {
    expect(plausiblePlate({ x: 0, y: 0, w: 120, h: 40 }, page)).toBe(true);
    expect(plausiblePlate({ x: 0, y: 0, w: 60, h: 60 }, page)).toBe(true); // two-line plates are nearly square
    expect(plausiblePlate({ x: 0, y: 0, w: 20, h: 200 }, page)).toBe(false);
    expect(plausiblePlate({ x: 0, y: 0, w: 900, h: 200 }, page)).toBe(false);
    expect(plausiblePlate({ x: 0, y: 0, w: 0, h: 10 }, page)).toBe(false);
  });
  it('padding grows the box and stays on the page', () => {
    const p = padPlate({ x: 100, y: 100, w: 100, h: 50 }, page, 0.1);
    expect(p).toEqual({ x: 90, y: 95, w: 120, h: 60 });
    const edge = padPlate({ x: 0, y: 0, w: 100, h: 50 }, page, 0.1);
    expect(edge.x).toBe(0);
    expect(edge.y).toBe(0);
    const far = padPlate({ x: 950, y: 770, w: 50, h: 30 }, page, 0.5);
    expect(far.x + far.w).toBeLessThanOrEqual(1000);
    expect(far.y + far.h).toBeLessThanOrEqual(800);
  });
});

describe('plate scan with a stand-in model', () => {
  it('maps what the model reports in each window back to the page', async () => {
    const w = 1600;
    const h = 1200;
    const raster = arrayRaster(w, h, new Uint8ClampedArray(w * h * 4).fill(128));
    let calls = 0;
    // Reports one plate in the middle of every window: a fifth of the window wide, a tenth tall.
    const model: Model = {
      async run(feeds) {
        calls++;
        expect(feeds.pixel_values.dims).toEqual([1, 3, 640, 640]);
        return { scores: { data: new Float32Array([0.9]), dims: [1, 1, 1] }, boxes: { data: new Float32Array([0.5, 0.5, 0.2, 0.1]), dims: [1, 1, 4] } };
      },
    };
    const found = await scanPlates(raster, model, { tile: 640, overlap: 0.2, minScore: 0.5 });
    expect(calls).toBeGreaterThan(1);
    expect(found).toHaveLength(calls);
    for (const p of found) {
      expect(p.box.x).toBeGreaterThanOrEqual(0);
      expect(p.box.x + p.box.w).toBeLessThanOrEqual(w + 1);
    }
    const level0 = found.filter((p) => p.level === 0);
    expect(level0[0].box.w).toBeCloseTo(128); // 0.2 * 640 at full size
    expect(await scanPlates(raster, model, { tile: 640, overlap: 0.2, minScore: 0.5, aborted: () => true })).toEqual([]);
  });
});
