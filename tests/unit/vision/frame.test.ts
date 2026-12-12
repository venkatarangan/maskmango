import { describe, expect, it } from 'vitest';
import { findFrame, lumaOf, type Luma } from '../../../src/core/detect/vision/frame';

/** A light page with a darker "photo" rectangle with a 3 px dark border, as grey levels. */
function page(w: number, h: number, frame: { x: number; y: number; w: number; h: number } | null): Luma {
  const data = new Uint8Array(w * h).fill(235);
  if (frame) {
    for (let y = frame.y; y < frame.y + frame.h; y++) {
      for (let x = frame.x; x < frame.x + frame.w; x++) {
        const edge = x < frame.x + 3 || x >= frame.x + frame.w - 3 || y < frame.y + 3 || y >= frame.y + frame.h - 3;
        data[y * w + x] = edge ? 40 : 170;
      }
    }
  }
  return { data, width: w, height: h };
}

describe('photo frame search', () => {
  const frame = { x: 40, y: 30, w: 230, h: 290 };
  it('finds the border around a face box inside it', () => {
    const f = findFrame(page(400, 400, frame), { x: 110, y: 70, w: 100, h: 120 });
    expect(f).not.toBeNull();
    expect(Math.abs(f!.x - 41)).toBeLessThanOrEqual(3);
    expect(Math.abs(f!.y - 31)).toBeLessThanOrEqual(3);
    expect(Math.abs(f!.x + f!.w - (frame.x + frame.w - 2))).toBeLessThanOrEqual(3);
    expect(Math.abs(f!.y + f!.h - (frame.y + frame.h - 2))).toBeLessThanOrEqual(3);
  });
  it('covers the photo up to its last row and column', () => {
    // a borderless photo on a light page: every one of its pixels must be inside the returned box
    const data = new Uint8Array(400 * 400).fill(235);
    for (let y = frame.y; y < frame.y + frame.h; y++) data.fill(40, y * 400 + frame.x, y * 400 + frame.x + frame.w);
    const f = findFrame({ data, width: 400, height: 400 }, { x: 110, y: 70, w: 100, h: 120 })!;
    expect(f.x).toBeLessThanOrEqual(frame.x);
    expect(f.y).toBeLessThanOrEqual(frame.y);
    expect(f.x + f.w).toBeGreaterThanOrEqual(frame.x + frame.w);
    expect(f.y + f.h).toBeGreaterThanOrEqual(frame.y + frame.h);
  });
  it('finds nothing on a plain page', () => {
    expect(findFrame(page(400, 400, null), { x: 110, y: 70, w: 100, h: 120 })).toBeNull();
  });
  it('needs all four sides', () => {
    // frame cut off on the right: the box at the page edge has no right side to find
    const f = findFrame(page(300, 400, { x: 40, y: 30, w: 400, h: 290 }), { x: 110, y: 70, w: 100, h: 120 });
    expect(f).toBeNull();
  });
  it('ignores a border farther than the search allows', () => {
    const far = { x: 0, y: 0, w: 400, h: 400 };
    expect(findFrame(page(400, 400, far), { x: 190, y: 190, w: 20, h: 20 })).toBeNull();
  });
  it('lumaOf turns RGBA into grey levels', () => {
    const l = lumaOf(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]), 3, 1);
    expect(Array.from(l.data)).toEqual([255, 0, 76]);
  });
});
