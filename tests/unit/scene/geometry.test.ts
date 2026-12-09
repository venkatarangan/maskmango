import { describe, expect, it } from 'vitest';
import { applyTransform, convexHull, invertPoint, mapRect, minAreaRect, normaliseRect, outputBoxToPage, padRect, rectBounds, rectCorners, straightenTransform, unclip, type Pt, type RotRect } from '../../../src/core/detect/scene/geometry';

const deg = (d: number) => (d * Math.PI) / 180;

/** The points of a filled rectangle rotated by `angle`. */
function rotated(cx: number, cy: number, w: number, h: number, angle: number): Pt[] {
  const pts: Pt[] = [];
  for (let u = -w / 2; u <= w / 2; u += 1) {
    for (let v = -h / 2; v <= h / 2; v += 1) {
      pts.push({ x: cx + u * Math.cos(angle) - v * Math.sin(angle), y: cy + u * Math.sin(angle) + v * Math.cos(angle) });
    }
  }
  return pts;
}

describe('convex hull', () => {
  it('drops interior and collinear points', () => {
    const hull = convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }, { x: 5, y: 0 }]);
    expect(hull).toHaveLength(4);
  });
});

describe('minimum-area rectangle', () => {
  it('recovers an upright rectangle', () => {
    const r = minAreaRect(rotated(100, 50, 80, 20, 0));
    expect(r.cx).toBeCloseTo(100, 0);
    expect(r.cy).toBeCloseTo(50, 0);
    expect(r.w).toBeCloseTo(80, 0);
    expect(r.h).toBeCloseTo(20, 0);
    expect(Math.abs(r.angle)).toBeLessThan(0.02);
  });
  for (const a of [-60, -25, 10, 33, 75]) {
    it(`recovers a rectangle rotated ${a} degrees`, () => {
      const r = minAreaRect(rotated(200, 120, 90, 24, deg(a)));
      expect(r.w).toBeCloseTo(90, 0);
      expect(r.h).toBeCloseTo(24, 0);
      expect(r.cx).toBeCloseTo(200, 0);
      expect(r.cy).toBeCloseTo(120, 0);
      expect(r.angle).toBeCloseTo(deg(a), 1);
    });
  }
  it('puts the long side along the text and keeps the angle within +-90 degrees', () => {
    const r = normaliseRect({ cx: 0, cy: 0, w: 10, h: 40, angle: 0 });
    expect(r.w).toBe(40);
    expect(r.h).toBe(10);
    expect(r.angle).toBeCloseTo(Math.PI / 2);
    expect(normaliseRect({ cx: 0, cy: 0, w: 40, h: 10, angle: deg(200) }).angle).toBeCloseTo(deg(20));
  });
  it('copes with nothing, one point and a line', () => {
    expect(minAreaRect([]).w).toBe(0);
    expect(minAreaRect([{ x: 3, y: 4 }])).toMatchObject({ cx: 3, cy: 4, w: 0, h: 0 });
    expect(minAreaRect([{ x: 0, y: 0 }, { x: 10, y: 0 }]).w).toBeCloseTo(10);
  });
});

describe('rotated rectangle to bounding box', () => {
  it('is the rectangle itself when upright', () => {
    expect(rectBounds({ cx: 50, cy: 30, w: 40, h: 10, angle: 0 })).toEqual({ x: 30, y: 25, w: 40, h: 10 });
  });
  it('turned 90 degrees swaps the sides', () => {
    const b = rectBounds({ cx: 50, cy: 30, w: 40, h: 10, angle: Math.PI / 2 });
    expect(b.w).toBeCloseTo(10);
    expect(b.h).toBeCloseTo(40);
    expect(b.x).toBeCloseTo(45);
    expect(b.y).toBeCloseTo(10);
  });
  it('at 45 degrees covers all four corners', () => {
    const r: RotRect = { cx: 100, cy: 100, w: 60, h: 20, angle: deg(45) };
    const b = rectBounds(r);
    for (const c of rectCorners(r)) {
      expect(c.x).toBeGreaterThanOrEqual(b.x - 1e-9);
      expect(c.x).toBeLessThanOrEqual(b.x + b.w + 1e-9);
      expect(c.y).toBeGreaterThanOrEqual(b.y - 1e-9);
      expect(c.y).toBeLessThanOrEqual(b.y + b.h + 1e-9);
    }
    expect(b.w).toBeCloseTo((60 + 20) * Math.SQRT1_2);
  });
});

describe('growing and mapping rectangles', () => {
  it('unclip grows each side by area * ratio / perimeter', () => {
    const r = unclip({ cx: 0, cy: 0, w: 100, h: 20, angle: 0 }, 1.5);
    const d = (100 * 20 * 1.5) / 240;
    expect(r.w).toBeCloseTo(100 + 2 * d);
    expect(r.h).toBeCloseTo(20 + 2 * d);
  });
  it('mapRect scales and shifts', () => {
    expect(mapRect({ cx: 10, cy: 20, w: 30, h: 8, angle: 0.5 }, 2, 100, 200)).toEqual({ cx: 120, cy: 240, w: 60, h: 16, angle: 0.5 });
  });
  it('padRect pads on every side', () => {
    expect(padRect({ cx: 0, cy: 0, w: 10, h: 4, angle: 0 }, 3, 1)).toMatchObject({ w: 16, h: 6 });
  });
});

describe('straightening a rotated line', () => {
  const r: RotRect = { cx: 300, cy: 200, w: 120, h: 30, angle: deg(20) };
  it('maps the rectangle corners to the corners of the output', () => {
    const m = straightenTransform(r, 240, 60);
    const [tl, tr, br, bl] = rectCorners(r).map((c) => applyTransform(m, c));
    expect(tl.x).toBeCloseTo(0);
    expect(tl.y).toBeCloseTo(0);
    expect(tr.x).toBeCloseTo(240);
    expect(tr.y).toBeCloseTo(0);
    expect(br.x).toBeCloseTo(240);
    expect(br.y).toBeCloseTo(60);
    expect(bl.x).toBeCloseTo(0);
    expect(bl.y).toBeCloseTo(60);
  });
  it('inverts', () => {
    const m = straightenTransform(r, 240, 60);
    const p = invertPoint(m, applyTransform(m, { x: 310, y: 190 }));
    expect(p.x).toBeCloseTo(310);
    expect(p.y).toBeCloseTo(190);
  });
  it('a word box in the straightened picture covers the same place on the page (as a bounding box)', () => {
    const m = straightenTransform(r, 240, 60);
    // the middle half of the line: x 60..180 of 240
    const page = outputBoxToPage(m, { x: 60, y: 0, w: 120, h: 60 });
    const mid = { x: r.cx, y: r.cy };
    expect(page.x).toBeLessThan(mid.x);
    expect(page.x + page.w).toBeGreaterThan(mid.x);
    expect(page.y).toBeLessThan(mid.y);
    expect(page.y + page.h).toBeGreaterThan(mid.y);
    // half the line (60 px) along the 20 degree direction, plus the height's share
    expect(page.w).toBeCloseTo(60 * Math.cos(deg(20)) + 30 * Math.sin(deg(20)), 0);
    expect(page.h).toBeCloseTo(60 * Math.sin(deg(20)) + 30 * Math.cos(deg(20)), 0);
  });
});
