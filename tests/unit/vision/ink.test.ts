import { describe, expect, it } from 'vitest';
import { adaptiveInk, clearBoxes, components, inkLines, signatureBox, type Ink } from '../../../src/core/detect/vision/ink';

/** A white page (grey levels) with dark filled rectangles; `scale` is ink pixels per page pixel. */
function raster(w: number, h: number, rects: { x: number; y: number; w: number; h: number; v?: number }[]): { luma: Uint8Array; w: number; h: number } {
  const luma = new Uint8Array(w * h).fill(240);
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) luma[y * w + x] = r.v ?? 20;
  return { luma, w, h };
}
const inkOf = (r: ReturnType<typeof raster>, scale = 1): Ink => adaptiveInk(r.luma, r.w, r.h, scale, 41);
const count = (ink: Ink) => ink.data.reduce((n, v) => n + v, 0);

describe('ink map', () => {
  it('marks dark strokes and not the plain page', () => {
    const ink = inkOf(raster(200, 100, [{ x: 50, y: 40, w: 60, h: 6 }]));
    expect(ink.data[43 * 200 + 80]).toBe(1);
    expect(ink.data[10 * 200 + 10]).toBe(0);
  });
  it('copes with a dark background: only strokes darker than it are ink', () => {
    const r = raster(200, 100, [{ x: 0, y: 0, w: 200, h: 100, v: 120 }, { x: 60, y: 45, w: 80, h: 4, v: 20 }]);
    const ink = inkOf(r);
    expect(ink.data[47 * 200 + 100]).toBe(1);
    expect(ink.data[5 * 200 + 5]).toBe(0);
  });
  it('clearBoxes removes ink inside page boxes without touching the original', () => {
    const ink = inkOf(raster(200, 100, [{ x: 50, y: 40, w: 60, h: 6 }, { x: 150, y: 40, w: 30, h: 6 }]));
    const before = count(ink);
    const cleared = clearBoxes(ink, [{ x: 40, y: 30, w: 80, h: 30 }]);
    expect(count(cleared)).toBeLessThan(before);
    expect(cleared.data[43 * 200 + 160]).toBe(1);
    expect(count(ink)).toBe(before);
  });
  it('works at a reduced scale and reports page coordinates', () => {
    // the page is 400 x 200; the ink map is half size
    const ink = inkOf(raster(200, 100, [{ x: 40, y: 30, w: 100, h: 6 }]), 0.5);
    const lines = inkLines(ink, { x: 0, y: 0, w: 400, h: 200 }, { minRowShare: 0.05, minHeight: 4, maxHeight: 60, gap: 2 });
    expect(lines).toHaveLength(1);
    expect(lines[0].x).toBeCloseTo(80, -1);
    expect(lines[0].y).toBeCloseTo(60, -1);
    expect(lines[0].w).toBeCloseTo(200, -1);
  });
});

describe('connected components', () => {
  it('separates strokes and measures them', () => {
    const ink = inkOf(raster(200, 100, [{ x: 10, y: 10, w: 20, h: 5 }, { x: 100, y: 50, w: 10, h: 30 }]));
    const parts = components(ink, { x0: 0, y0: 0, x1: 200, y1: 100 });
    expect(parts).toHaveLength(2);
    expect(parts.map((p) => p.x1 - p.x0).sort((a, b) => a - b)).toEqual([10, 20]);
  });
});

describe('ink lines', () => {
  const opts = { minRowShare: 0.04, minHeight: 6, maxHeight: 50, gap: 2 };
  it('finds text-like lines top to bottom with their horizontal extent', () => {
    // two "lines": rows of short strokes
    const rects = [];
    for (let i = 0; i < 12; i++) rects.push({ x: 20 + i * 12, y: 20, w: 6, h: 14 }, { x: 20 + i * 12, y: 60, w: 6, h: 14 });
    const lines = inkLines(inkOf(raster(300, 120, rects)), { x: 0, y: 0, w: 300, h: 120 }, opts);
    expect(lines).toHaveLength(2);
    expect(lines[0].y).toBeLessThan(lines[1].y);
    expect(lines[0].x).toBeCloseTo(20, -1);
    expect(lines[0].h).toBeGreaterThanOrEqual(12);
  });
  it('ignores specks and pictures by height', () => {
    const tall = raster(300, 200, [{ x: 20, y: 20, w: 260, h: 150 }]);
    expect(inkLines(inkOf(tall), { x: 0, y: 0, w: 300, h: 200 }, { ...opts, maxHeight: 40 })).toEqual([]);
    const speck = raster(300, 120, [{ x: 20, y: 20, w: 40, h: 2 }]);
    expect(inkLines(inkOf(speck), { x: 0, y: 0, w: 300, h: 120 }, opts)).toEqual([]);
  });
  it('stays inside the band it is given', () => {
    const r = raster(300, 120, [{ x: 20, y: 20, w: 200, h: 12 }, { x: 20, y: 80, w: 200, h: 12 }]);
    const lines = inkLines(inkOf(r), { x: 0, y: 60, w: 300, h: 60 }, opts);
    expect(lines).toHaveLength(1);
    expect(lines[0].y).toBeGreaterThan(60);
  });
  it('joins rows split by a small gap (marks above and below the line)', () => {
    const r = raster(300, 120, [{ x: 20, y: 20, w: 200, h: 5 }, { x: 20, y: 28, w: 200, h: 5 }]);
    expect(inkLines(inkOf(r), { x: 0, y: 0, w: 300, h: 120 }, { ...opts, gap: 4 })).toHaveLength(1);
  });
});

describe('signature search', () => {
  const opts = { maxHeightFactor: 3, maxWidthFactor: 4, minInkShare: 0.012, minInkPixels: 60 };
  const page = { width: 600, height: 300 };
  const label = { x: 40, y: 150, w: 120, h: 24 };
  /** A scribble: many short diagonal strokes. */
  const scribble = (x0: number, y0: number) => Array.from({ length: 14 }, (_, i) => ({ x: x0 + i * 9, y: y0 + (i % 2) * 14, w: 8, h: 10 }));

  it('finds handwriting to the right of the label', () => {
    const ink = inkOf(raster(600, 300, scribble(200, 148)));
    const box = signatureBox(ink, label, page, opts);
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(190);
    expect(box!.x + box!.w).toBeLessThanOrEqual(40 + 120 + 24 * 0.3 + 4 * 120 + 5);
  });
  it('finds handwriting above the label', () => {
    const ink = inkOf(raster(600, 300, scribble(60, 100)));
    expect(signatureBox(ink, label, page, opts)).not.toBeNull();
  });
  it('does not take a ruled line to sign on for a signature', () => {
    const ink = inkOf(raster(600, 300, [{ x: 200, y: 172, w: 300, h: 2 }]));
    expect(signatureBox(ink, label, page, opts)).toBeNull();
  });
  it('finds nothing on a blank page or far from the label', () => {
    expect(signatureBox(inkOf(raster(600, 300, [])), label, page, opts)).toBeNull();
    // ink 200 px below the label, outside the 3-label-height window
    expect(signatureBox(inkOf(raster(600, 300, scribble(200, 260))), label, page, opts)).toBeNull();
  });
  it('is bounded: ink beyond 4 label widths to the right is not part of it', () => {
    const ink = inkOf(raster(900, 300, scribble(40 + 120 + 4 * 120 + 100, 148)));
    expect(signatureBox(ink, label, { width: 900, height: 300 }, opts)).toBeNull();
  });
});
