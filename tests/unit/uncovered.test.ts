import { describe, expect, it } from 'vitest';
import { erasureBox, inkRegions } from '../../src/core/load/uncovered';
import { randomFileName } from '../../src/core/export/filename';

const W = 400;
const H = 300;
function page(rects: [number, number, number, number][]) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (const [x, y, w, h] of rects) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set([0, 0, 0, 255], (j * W + i) * 4);
  return { data, width: W, height: H };
}
/** A row of letter-sized marks. */
const word = (x: number, y: number): [number, number, number, number][] => Array.from({ length: 8 }, (_, i) => [x + i * 9, y, 5, 13]);

describe('inkRegions', () => {
  it('finds nothing on a blank page, or one with only rules, a box and a filled banner', () => {
    expect(inkRegions(page([]))).toEqual([]);
    expect(inkRegions(page([[20, 40, 360, 1], [20, 60, 1, 200], [40, 100, 300, 2]]))).toEqual([]);
    expect(inkRegions(page([[0, 0, W, 90]]))).toEqual([]);
  });

  it('ignores specks and slivers', () => {
    expect(inkRegions(page([[50, 50, 3, 3], [200, 100, 60, 2]]))).toEqual([]);
  });

  it('boxes a line of letter-like marks, with a margin, and keeps separate lines apart', () => {
    const found = inkRegions(page([...word(50, 50), ...word(50, 200)]));
    expect(found).toHaveLength(2);
    expect(found[0].x).toBeLessThan(50);
    expect(found[0].x + found[0].w).toBeGreaterThan(118);
    expect(found[0].y + found[0].h).toBeGreaterThan(63);
    expect(found[0].y + found[0].h).toBeLessThan(200);
  });

  it('erasureBox grows a word box on every side', () => {
    const b = erasureBox({ x: 100, y: 100, w: 50, h: 20 });
    expect(b.x).toBeLessThan(100);
    expect(b.y).toBeLessThan(100);
    expect(b.w).toBeGreaterThan(50);
    expect(b.h).toBeGreaterThan(20);
  });
});

describe('randomFileName', () => {
  it('keeps only the extension, and differs each time', () => {
    const a = randomFileName('Ravi ABCPK1234F-masked.pdf');
    expect(a).toMatch(/^masked-[a-z0-9]{8}\.pdf$/);
    expect(randomFileName('x-masked.jpeg')).toMatch(/\.jpeg$/);
    expect(randomFileName('Ravi ABCPK1234F-masked.pdf')).not.toBe(a);
  });
});
