import { describe, expect, it } from 'vitest';
import { snapToInk } from '../../../src/core/detect/vision/snap';
import type { Ink } from '../../../src/core/detect/vision/ink';

const W = 300;
const H = 200;
function ink(rows: [number, number][], x0 = 20, x1 = 280): Ink {
  const data = new Uint8Array(W * H);
  for (const [a, b] of rows) for (let y = a; y < b; y++) for (let x = x0; x < x1; x += 3) data[y * W + x] = 1;
  return { width: W, height: H, data, scale: 1 };
}

describe('snapToInk', () => {
  it('grows a box that is too short for its printing (tops and tails of the letters left out)', () => {
    const i = ink([[80, 104]]);
    const s = snapToInk({ x: 20, y: 82, w: 260, h: 20 }, i);
    expect(s.y).toBeLessThanOrEqual(81);
    expect(s.y + s.h).toBeGreaterThanOrEqual(103);
  });
  it('does not grow into the line next to it', () => {
    const i = ink([[80, 96], [104, 120]]);
    const s = snapToInk({ x: 20, y: 80, w: 260, h: 14 }, i);
    expect(s.y + s.h).toBeLessThanOrEqual(99);
  });
  it('cuts a box that is much too tall (number line, rule under it, text below) to the band at its middle', () => {
    // printing at 80..104, a rule at 112..114, more text at 124..146
    const i = ink([[80, 104], [112, 114], [124, 146]]);
    const snapped = snapToInk({ x: 20, y: 56, w: 260, h: 80 }, i);
    expect(snapped.y).toBeGreaterThanOrEqual(78);
    expect(snapped.y + snapped.h).toBeLessThanOrEqual(107);
    expect(snapped.x).toBe(20);
    expect(snapped.w).toBe(260);
  });
  it('keeps a box that fits its ink', () => {
    const i = ink([[80, 104]]);
    const box = { x: 20, y: 78, w: 260, h: 30 };
    expect(snapToInk(box, i)).toBe(box);
  });
  it('keeps the box when there is no ink to go by', () => {
    const box = { x: 20, y: 40, w: 100, h: 60 };
    expect(snapToInk(box, ink([]))).toBe(box);
  });
  it('does not shrink a box to a stray speck', () => {
    const box = { x: 20, y: 40, w: 200, h: 80 };
    expect(snapToInk(box, ink([[78, 80]], 20, 40))).toBe(box);
  });
  it('holds a line with small gaps (accents, thin strokes) together', () => {
    const i = ink([[80, 90], [92, 104]]);
    const s = snapToInk({ x: 20, y: 60, w: 260, h: 90 }, i);
    expect(s.y).toBeLessThanOrEqual(81);
    expect(s.y + s.h).toBeGreaterThanOrEqual(104);
  });
  it('takes the faint rows of sparse printing (a few digit groups in a wide box) into the band', () => {
    // digits at both ends of the line only; the middle rows of the digits are thinner than the usual share of the ink columns
    const data = new Uint8Array(W * H);
    for (let x = 20; x < 280; x += 3) data[74 * W + x] = 1; // a rule above, which makes the ink columns many
    for (let y = 80; y < 99; y++) {
      const dense = y < 86 || y >= 93;
      for (let x = 20; x < 280; x += 3) if ((x < 60 || x > 240) && (dense || x % 9 === 2)) data[y * W + x] = 1;
    }
    const s = snapToInk({ x: 20, y: 80, w: 260, h: 12 }, { width: W, height: H, data, scale: 1 });
    expect(s.y + s.h).toBeGreaterThanOrEqual(98);
  });
});
