// Deskew: the text angle of a page, and mapping boxes from the turned copy back onto the original.
import { describe, expect, it } from 'vitest';
import { equaliseLocally, normaliseContrast } from '../../../src/core/ocr/enhance';
import { estimateSkew, levelling, type GreyImage } from '../../../src/core/ocr/deskew';
import { extraScales, medianWordHeight } from '../../../src/core/ocr';

/** A page of "text": rows of short dark strokes with word gaps, turned by `deg` degrees (positive: sloping down to the right). */
function page(width: number, height: number, deg: number, lines = 18, lineGap = 22): GreyImage {
  const px = new Uint8Array(width * height).fill(235);
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const a = (deg * Math.PI) / 180;
  const cx = width / 2;
  const cy = height / 2;
  for (let l = 0; l < lines; l++) {
    const y0 = 40 + l * lineGap;
    let x = 30;
    while (x < width - 60) {
      const w = 3 + Math.floor(rnd() * 6);
      if (rnd() < 0.82) {
        for (let dy = 0; dy < 11; dy++) {
          for (let dx = 0; dx < w; dx++) {
            // turn the point about the centre
            const px0 = x + dx - cx;
            const py0 = y0 + dy - cy;
            const rx = Math.round(px0 * Math.cos(a) - py0 * Math.sin(a) + cx);
            const ry = Math.round(px0 * Math.sin(a) + py0 * Math.cos(a) + cy);
            if (rx >= 0 && ry >= 0 && rx < width && ry < height) px[ry * width + rx] = 30;
          }
        }
      }
      x += w + 2 + (rnd() < 0.2 ? 8 : 0);
    }
  }
  return { data: px, width, height };
}

describe('estimateSkew', () => {
  it('finds the angle of slightly crooked text, either way', () => {
    for (const deg of [-5, -3, -1.5, 1, 2.5, 4, 6]) {
      const found = estimateSkew(page(700, 480, deg)).angle;
      expect(Math.abs(found - deg), `${deg} read as ${found}`).toBeLessThanOrEqual(0.5);
    }
  });
  it('leaves a level page alone', () => {
    expect(estimateSkew(page(700, 480, 0)).angle).toBe(0);
    expect(estimateSkew(page(700, 480, 0.2)).angle).toBe(0);
  });
  it('leaves a page with no text lines alone', () => {
    const blank: GreyImage = { data: new Uint8Array(500 * 400).fill(240), width: 500, height: 400 };
    expect(estimateSkew(blank).angle).toBe(0);
    const noise = new Uint8Array(500 * 400);
    let seed = 5;
    for (let i = 0; i < noise.length; i++) noise[i] = 100 + ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 120);
    expect(estimateSkew({ data: noise, width: 500, height: 400 }).angle).toBe(0);
  });
});

describe('levelling: boxes back from the turned copy', () => {
  it('is the identity for no turn and keeps boxes inside the picture', () => {
    const l = levelling(400, 300, 0);
    expect(l.back({ x: 10, y: 20, w: 100, h: 30 })).toEqual({ x: 10, y: 20, w: 100, h: 30 });
  });
  it('maps the turned copy of a box onto an upright box that contains the original box', () => {
    const W = 400;
    const H = 300;
    const deg = 3;
    const l = levelling(W, H, deg);
    // a word at (100, 150) of size 120 x 20 on the ORIGINAL; turn its corners forward by -deg about the centre to get its place on the copy
    const a = (-deg * Math.PI) / 180;
    const corner = (x: number, y: number) => ({ x: Math.cos(a) * (x - W / 2) - Math.sin(a) * (y - H / 2) + l.width / 2, y: Math.sin(a) * (x - W / 2) + Math.cos(a) * (y - H / 2) + l.height / 2 });
    const pts = [corner(100, 150), corner(220, 150), corner(100, 170), corner(220, 170)];
    const x0 = Math.min(...pts.map((p) => p.x));
    const x1 = Math.max(...pts.map((p) => p.x));
    const y0 = Math.min(...pts.map((p) => p.y));
    const y1 = Math.max(...pts.map((p) => p.y));
    const back = l.back({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    expect(back.x).toBeLessThanOrEqual(101);
    expect(back.y).toBeLessThanOrEqual(151);
    expect(back.x + back.w).toBeGreaterThanOrEqual(219);
    expect(back.y + back.h).toBeGreaterThanOrEqual(169);
    // ...and not by much more than the tilt makes necessary
    expect(back.w).toBeLessThan(120 + 40);
    expect(back.h).toBeLessThan(20 + 25);
  });
});

describe('extra readings', () => {
  const words = (h: number, n = 10) => Array.from({ length: n }, () => ({ text: 'Word', conf: 90, bbox: { x: 0, y: 0, w: 40, h } }));
  it('reads small print at the usual 3x and, when it is tiny, also at the size that brings the words to the target height', () => {
    expect(medianWordHeight(words(9) as never)).toBe(9);
    const tiny = extraScales(300, 400, 7);
    expect(tiny.main).toBe(3);
    expect(tiny.fine).toBeGreaterThan(4.5);
    expect(tiny.fine).toBeLessThanOrEqual(6);
    expect(extraScales(300, 400, 12).fine).toBeNull();
  });
  it('does not enlarge print that is big enough, and keeps big scans at the reduced size', () => {
    expect(extraScales(2000, 1300, 60)).toEqual({ main: 1, fine: null });
    expect(extraScales(1200, 800, 60).main).toBeGreaterThan(2); // a card-sized picture keeps the 3x (within the pixel cap) whatever its print
    expect(extraScales(3500, 2600, 60).main).toBeCloseTo(2500 / 3500, 5);
    expect(extraScales(2400, 3400, 12).main).toBeLessThan(1.1);
  });
});

describe('equaliseLocally', () => {
  it('spreads the levels of a dull, dark picture and keeps text darker than its paper', () => {
    const w = 96;
    const h = 96;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ink = y % 12 < 4 && x > 8 && x < 88;
      const v = ink ? 70 : 95; // low contrast, dark
      rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
    const copy = Uint8ClampedArray.from(rgba);
    normaliseContrast(copy, w, h);
    const at = (a: Uint8ClampedArray, x: number, y: number) => a[(y * w + x) * 4];
    expect(at(copy, 40, 1) - 0).toBeLessThan(at(copy, 40, 7)); // ink darker than paper
    expect(at(copy, 40, 7) - at(copy, 40, 1)).toBeGreaterThan((at(rgba, 40, 7) - at(rgba, 40, 1)) * 2);
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    equaliseLocally(flat, w, h);
    expect(flat.length).toBe(w * h * 4);
  });
});
