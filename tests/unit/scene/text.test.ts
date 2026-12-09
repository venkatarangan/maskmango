import { describe, expect, it } from 'vitest';
import { arrayRaster } from '../../../src/core/detect/scene/raster';
import { pickRegions } from '../../../src/core/detect/scene/engine';
import { rectBounds } from '../../../src/core/detect/scene/geometry';
import { cropBoxToPage, normaliseContrast, prepareCrop } from '../../../src/core/detect/scene/textcrop';
import { dbRegions, dedupeRegions, textDetInput, textDetWindows, type TextRegion } from '../../../src/core/detect/scene/textdet';
import { ctcDecode, digitCount, lineWords, recDictionary, recInput } from '../../../src/core/detect/scene/textrec';

describe('text detection', () => {
  it('input is planar BGR, ImageNet-normalised, padded with black', () => {
    const t = textDetInput({ data: new Uint8ClampedArray([255, 0, 0, 255]), width: 1, height: 1 });
    expect(t.dims).toEqual([1, 3, 32, 32]);
    const plane = 32 * 32;
    // a red pixel: B and G are 0, R is 1; the channel constants are applied in plane order
    expect(t.data[0]).toBeCloseTo((0 - 0.485) / 0.229, 4);
    expect(t.data[plane]).toBeCloseTo((0 - 0.456) / 0.224, 4);
    expect(t.data[2 * plane]).toBeCloseTo((1 - 0.406) / 0.225, 4);
    expect(t.data[1]).toBeCloseTo((0 - 0.485) / 0.229, 4); // padding
  });

  const map = (w: number, h: number, blobs: { x: number; y: number; w: number; h: number; p: number }[]) => {
    const prob = new Float32Array(w * h);
    for (const b of blobs) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) prob[y * w + x] = b.p;
    return prob;
  };

  it('finds a blob as a rectangle, grown by the unclip ratio', () => {
    const regions = dbRegions(map(100, 60, [{ x: 20, y: 20, w: 40, h: 8, p: 0.9 }]), 100, 60);
    expect(regions).toHaveLength(1);
    const r = regions[0].rect;
    expect(r.cx).toBeCloseTo(40, 0);
    expect(r.cy).toBeCloseTo(24, 0);
    expect(r.w).toBeGreaterThan(40);
    expect(r.h).toBeGreaterThan(8);
    expect(regions[0].score).toBeCloseTo(0.9);
  });
  it('keeps separate blobs apart, drops weak and tiny ones', () => {
    const prob = map(120, 60, [
      { x: 5, y: 5, w: 30, h: 6, p: 0.9 },
      { x: 60, y: 30, w: 30, h: 6, p: 0.9 },
      { x: 5, y: 40, w: 30, h: 6, p: 0.4 }, // weak: mean below boxScore
      { x: 100, y: 5, w: 2, h: 2, p: 0.95 }, // tiny
    ]);
    expect(dbRegions(prob, 120, 60)).toHaveLength(2);
  });
  it('finds a slanted line at its angle', () => {
    const w = 120;
    const h = 120;
    const prob = new Float32Array(w * h);
    const a = Math.atan2(1, 3); // slope 1/3, about 18 degrees
    for (let u = 0; u < 70; u += 0.5) for (let v = -3; v <= 3; v += 0.5) {
      const x = Math.round(20 + u * Math.cos(a) - v * Math.sin(a));
      const y = Math.round(30 + u * Math.sin(a) + v * Math.cos(a));
      prob[y * w + x] = 0.9;
    }
    const [r] = dbRegions(prob, w, h);
    expect(r.rect.angle).toBeCloseTo(a, 1);
    expect(r.rect.w).toBeGreaterThan(65);
  });
  it('windows cover the page', () => {
    const wins = textDetWindows({ width: 3000, height: 2000 }, { tile: 960, overlap: 0.12, scale: 1 });
    expect(wins.length).toBeGreaterThan(1);
    expect(Math.max(...wins.map((b) => b.x + b.w))).toBeGreaterThanOrEqual(3000 - 1);
    expect(Math.max(...wins.map((b) => b.y + b.h))).toBeGreaterThanOrEqual(2000 - 1);
    expect(textDetWindows({ width: 800, height: 600 }, { tile: 960, overlap: 0.12, scale: 1 })).toHaveLength(1);
  });
  it('dedupes regions found in overlapping windows, keeping the better score', () => {
    const a: TextRegion = { rect: { cx: 100, cy: 50, w: 80, h: 20, angle: 0 }, score: 0.7 };
    const b: TextRegion = { rect: { cx: 102, cy: 51, w: 80, h: 20, angle: 0 }, score: 0.9 };
    const c: TextRegion = { rect: { cx: 400, cy: 50, w: 80, h: 20, angle: 0 }, score: 0.8 };
    const out = dedupeRegions([a, b, c]);
    expect(out).toHaveLength(2);
    expect(out.find((r) => r.rect.cx < 200)!.score).toBe(0.9);
  });
});

describe('which regions are read', () => {
  const t = { maxRegions: 2, minHeight: 6, maxHeight: 400, skipCovered: 0.7 };
  const reg = (cx: number, w: number, h: number, score: number): TextRegion => ({ rect: { cx, cy: 50, w, h, angle: 0 }, score });
  it('drops illegible, huge and too-square regions, caps the count, best first', () => {
    const picked = pickRegions([reg(0, 50, 4, 0.9), reg(100, 50, 500, 0.9), reg(200, 10, 20, 0.9), reg(300, 60, 12, 0.6), reg(400, 60, 12, 0.8), reg(500, 60, 12, 0.7)], [], t);
    expect(picked.map((r) => r.rect.cx)).toEqual([400, 500]);
  });
  it('skips what the page OCR already read', () => {
    const covered = [{ x: 270, y: 44, w: 70, h: 14 }];
    expect(pickRegions([reg(300, 60, 12, 0.6)], covered, t)).toHaveLength(0);
    expect(pickRegions([reg(300, 60, 12, 0.6)], [{ x: 0, y: 0, w: 10, h: 10 }], t)).toHaveLength(1);
  });
});

describe('preparing a crop for the recogniser', () => {
  const w = 200;
  const h = 100;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const on = (i % w) > 60 && (i % w) < 140 && Math.floor(i / w) > 40 && Math.floor(i / w) < 60;
    px.set(on ? [230, 230, 230, 255] : [30, 30, 30, 255], i * 4);
  }
  const raster = arrayRaster(w, h, px);
  const rect = { cx: 100, cy: 50, w: 80, h: 20, angle: 0 };

  it('enlarges a small line to about 48 px and maps boxes back to the page', () => {
    const crop = prepareCrop(raster, rect)!;
    expect(crop.pixels.height).toBeGreaterThan(40);
    expect(crop.pixels.height).toBeLessThan(120);
    const back = cropBoxToPage(crop, { x: 0, y: 0, w: crop.pixels.width, h: crop.pixels.height });
    expect(back.x).toBeLessThan(60);
    expect(back.x + back.w).toBeGreaterThan(140);
    expect(back.y).toBeLessThan(40);
  });
  it('makes light-on-dark text dark on light', () => {
    const crop = prepareCrop(raster, rect)!;
    const mid = crop.pixels.data[(Math.floor(crop.pixels.height / 2) * crop.pixels.width + Math.floor(crop.pixels.width / 2)) * 4];
    const corner = crop.pixels.data[0];
    expect(corner).toBeGreaterThan(mid);
  });
  it('refuses specks', () => {
    expect(prepareCrop(raster, { cx: 10, cy: 10, w: 3, h: 2, angle: 0 })).toBeNull();
  });
  it('stretches contrast and reports inversion', () => {
    const make = (ground: number, ink: number) => {
      const data = new Uint8ClampedArray(20 * 10 * 4);
      for (let i = 0; i < 200; i++) {
        const inside = i % 20 > 5 && i % 20 < 15 && Math.floor(i / 20) > 3 && Math.floor(i / 20) < 7;
        const v = inside ? ink : ground;
        data.set([v, v, v, 255], i * 4);
      }
      return { data, width: 20, height: 10 };
    };
    const dark = make(200, 90);
    expect(normaliseContrast(dark).inverted).toBe(false);
    expect(dark.data[0]).toBe(255); // ground stretched to white
    expect(dark.data[(5 * 20 + 10) * 4]).toBe(0); // ink to black
    const light = make(40, 170);
    expect(normaliseContrast(light).inverted).toBe(true);
    expect(light.data[0]).toBe(255);
    expect(light.data[(5 * 20 + 10) * 4]).toBe(0);
  });
  it('a rotated line is straightened to an upright crop', () => {
    const big = arrayRaster(300, 300, new Uint8ClampedArray(300 * 300 * 4).fill(255));
    const crop = prepareCrop(big, { cx: 150, cy: 150, w: 120, h: 20, angle: 0.5 })!;
    expect(crop.pixels.width).toBeGreaterThan(crop.pixels.height * 4);
    const b = cropBoxToPage(crop, { x: 0, y: 0, w: crop.pixels.width, h: crop.pixels.height });
    expect(b.w).toBeGreaterThan(rectBounds({ cx: 0, cy: 0, w: 120, h: 20, angle: 0 }).w - 1);
  });
});

describe('recognition output', () => {
  const dict = recDictionary('a\nb\n1\n2');
  it('puts the CTC blank first and a space last', () => {
    expect(dict).toEqual(['', 'a', 'b', '1', '2', ' ']);
  });
  /** One-hot time steps over the six classes. */
  const steps = (...cls: number[]) => {
    const data = new Float32Array(cls.length * 6);
    cls.forEach((c, t) => (data[t * 6 + c] = 0.9));
    return { data, dims: [1, cls.length, 6] };
  };
  it('greedy-decodes: repeats merge, blanks separate repeats', () => {
    const line = ctcDecode(steps(1, 1, 0, 1, 3, 3, 0, 0, 4), dict);
    expect(line.text).toBe('aa12');
    expect(line.chars.map((c) => [c.from, c.to])).toEqual([[0, 1], [3, 3], [4, 5], [8, 8]]);
    expect(line.steps).toBe(9);
    expect(line.conf).toBeCloseTo(0.9);
  });
  it('an empty reading has no text and no confidence', () => {
    const line = ctcDecode(steps(0, 0, 0), dict);
    expect(line.text).toBe('');
    expect(line.conf).toBe(0);
  });
  it('splits words at spaces, boxing each by its time steps', () => {
    const line = ctcDecode(steps(3, 4, 0, 5, 0, 1, 2), dict);
    expect(line.text).toBe('12 ab');
    const words = lineWords(line, 70, 20);
    expect(words.map((w) => w.text)).toEqual(['12', 'ab']);
    expect(words[0].box.x).toBeLessThan(words[1].box.x);
    for (const w of words) {
      expect(w.box.h).toBe(20);
      expect(w.box.x + w.box.w).toBeLessThanOrEqual(70 + 10);
    }
  });
  it('recInput scales to 48 px tall, width a multiple of 4, BGR in -1..1', () => {
    const t = recInput({ data: new Uint8ClampedArray(100 * 20 * 4).fill(255), width: 100, height: 20 });
    expect(t.dims[2]).toBe(48);
    expect(t.dims[3] % 4).toBe(0);
    expect(t.dims[3]).toBe(240);
    expect(t.data[0]).toBeCloseTo(1);
  });
  it('counts digits', () => expect(digitCount('a1b22 7')).toBe(4));
});
