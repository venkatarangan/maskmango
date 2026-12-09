import { describe, expect, it } from 'vitest';
import { planTiles, pointToPage, tileToPage, windowStarts } from '../../../src/core/detect/scene/tiles';

const opts = { tile: 640, overlap: 0.2 };

describe('window starts', () => {
  it('one window when the image fits', () => expect(windowStarts(600, 640, 0.2)).toEqual([0]));
  it('strides by the non-overlapping share and ends flush with the edge', () => {
    const s = windowStarts(2000, 640, 0.2);
    expect(s[0]).toBe(0);
    expect(s[1]).toBeCloseTo(512);
    expect(s[s.length - 1]).toBe(2000 - 640);
    for (let i = 1; i < s.length; i++) expect(s[i] - s[i - 1]).toBeLessThanOrEqual(512.001);
  });
});

describe('tile pyramid', () => {
  it('searches a small picture as one window', () => {
    const t = planTiles({ width: 500, height: 400 }, opts);
    expect(t).toHaveLength(1);
    expect(t[0].scale).toBe(1);
  });
  it('adds a 2x level for small pictures when asked', () => {
    const t = planTiles({ width: 500, height: 400 }, { ...opts, enlargeBelow: 900 });
    expect(t.map((x) => x.scale)).toContain(2);
    expect(t.some((x) => x.level > 0)).toBe(true);
  });
  it('halves until the picture fits one window', () => {
    const t = planTiles({ width: 4000, height: 3000 }, opts);
    const scales = [...new Set(t.map((x) => x.scale))];
    expect(scales).toEqual([1, 0.5, 0.25, 0.125]);
    expect(t.filter((x) => x.scale === 0.125)).toHaveLength(1);
  });
  it('can start at half size', () => {
    const t = planTiles({ width: 4000, height: 3000 }, { ...opts, startScale: 0.5 });
    expect(Math.max(...t.map((x) => x.scale))).toBe(0.5);
  });
  it('covers every pixel at every level', () => {
    const size = { width: 1900, height: 1300 };
    for (const level of [...new Set(planTiles(size, opts).map((t) => t.level))]) {
      const tiles = planTiles(size, opts).filter((t) => t.level === level);
      for (let x = 0; x < size.width; x += 37) {
        for (let y = 0; y < size.height; y += 41) {
          expect(tiles.some((t) => x >= t.src.x - 0.5 && x <= t.src.x + t.src.w + 0.5 && y >= t.src.y - 0.5 && y <= t.src.y + t.src.h + 0.5), `${level}:${x},${y}`).toBe(true);
        }
      }
    }
  });
  it('an object no wider than the overlap fits whole inside some window of its level', () => {
    const size = { width: 3000, height: 2000 };
    const tiles = planTiles(size, opts).filter((t) => t.level === 0);
    for (let x = 0; x <= size.width - 120; x += 53) {
      for (let y = 0; y <= size.height - 120; y += 59) {
        expect(tiles.some((t) => x >= t.src.x - 0.5 && x + 120 <= t.src.x + t.src.w + 0.5 && y >= t.src.y - 0.5 && y + 120 <= t.src.y + t.src.h + 0.5), `${x},${y}`).toBe(true);
      }
    }
  });
  it('maps boxes and points found in a tile back to the page', () => {
    const tile = { src: { x: 100, y: 200, w: 640, h: 640 }, outW: 320, outH: 320, scale: 0.5, level: 1 };
    expect(tileToPage({ x: 10, y: 20, w: 30, h: 40 }, tile)).toEqual({ x: 120, y: 240, w: 60, h: 80 });
    expect(pointToPage({ x: 10, y: 20 }, tile)).toEqual({ x: 120, y: 240 });
  });
});
