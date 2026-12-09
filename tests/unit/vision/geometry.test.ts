import { describe, expect, it } from 'vitest';
import { config } from '../../../src/config';
import { acceptFaces, barcodeScanPlan, containment, cornersToBox, expandFace, faceScanPlan, iou, mergeBoxes, nms, plausibleFace, tileRects, toPage, type Detection } from '../../../src/core/detect/vision/geometry';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

describe('overlap measures', () => {
  it('iou and containment', () => {
    expect(iou(box(0, 0, 10, 10), box(0, 0, 10, 10))).toBe(1);
    expect(iou(box(0, 0, 10, 10), box(20, 20, 10, 10))).toBe(0);
    expect(iou(box(0, 0, 10, 10), box(5, 0, 10, 10))).toBeCloseTo(1 / 3);
    expect(containment(box(0, 0, 100, 100), box(10, 10, 20, 20))).toBe(1);
    expect(containment(box(0, 0, 10, 10), box(5, 5, 10, 10))).toBeCloseTo(0.25);
  });
});

describe('non-maximum suppression', () => {
  const d = (b: ReturnType<typeof box>, score: number): Detection => ({ box: b, score });
  it('keeps the best of boxes on the same face and counts the votes', () => {
    const out = nms([d(box(100, 100, 50, 50), 0.6), d(box(104, 102, 50, 50), 0.9), d(box(98, 101, 52, 50), 0.7)]);
    expect(out).toHaveLength(1);
    expect(out[0].score).toBe(0.9);
    expect(out[0].votes).toBe(3);
  });
  it('keeps separate faces apart', () => {
    const out = nms([d(box(0, 0, 50, 50), 0.9), d(box(200, 0, 50, 50), 0.8)]);
    expect(out.map((o) => o.score)).toEqual([0.9, 0.8]);
    expect(out.every((o) => o.votes === 1)).toBe(true);
  });
  it('swallows a part of a face that a tile saw (contained, small overlap ratio)', () => {
    const out = nms([d(box(100, 100, 100, 100), 0.9), d(box(110, 110, 30, 30), 0.5)]);
    expect(out).toHaveLength(1);
  });
  it('does not change its input', () => {
    const input = [d(box(0, 0, 10, 10), 0.5), d(box(0, 0, 10, 10), 0.6)];
    nms(input);
    expect(input[0].votes).toBeUndefined();
  });
});

describe('which merged detections are faces', () => {
  const rule = { strong: 0.7, weak: 0.55, weakVotes: 5 };
  const m = (score: number, votes: number): Detection => ({ box: box(0, 0, 10, 10), score, votes });
  it('accepts a confident detection with a single vote', () => expect(acceptFaces([m(0.9, 1)], rule)).toHaveLength(1));
  it('accepts a fairly confident detection when many tiles agree', () => expect(acceptFaces([m(0.6, 6)], rule)).toHaveLength(1));
  it('rejects a fairly confident detection seen by few tiles', () => expect(acceptFaces([m(0.6, 3)], rule)).toHaveLength(0));
  it('rejects a weak detection however many agree', () => expect(acceptFaces([m(0.45, 9)], rule)).toHaveLength(0));
  it('uses the configured rule by default', () => {
    const r = config.vision.face.accept;
    expect(acceptFaces([m(r.strong, 1)])).toHaveLength(1);
    expect(acceptFaces([m(r.strong - 0.01, 1)])).toHaveLength(0);
  });
});

describe('face mask expansion', () => {
  const size = { width: 1000, height: 1000 };
  it('grows 25% wider (12.5% each side), 40% up and 15% down', () => {
    const m = expandFace(box(400, 400, 100, 100), size);
    expect(m.x).toBeCloseTo(387.5);
    expect(m.w).toBeCloseTo(125);
    expect(m.y).toBeCloseTo(360);
    expect(m.h).toBeCloseTo(155);
  });
  it('stays on the page', () => {
    const m = expandFace(box(0, 0, 100, 100), size);
    expect(m.x).toBe(0);
    expect(m.y).toBe(0);
    const e = expandFace(box(920, 920, 80, 80), size);
    expect(e.x + e.w).toBeLessThanOrEqual(1000);
    expect(e.y + e.h).toBeLessThanOrEqual(1000);
  });
  it('plausibleFace rejects slivers', () => {
    expect(plausibleFace(box(0, 0, 100, 120))).toBe(true);
    expect(plausibleFace(box(0, 0, 400, 20))).toBe(false);
    expect(plausibleFace(box(0, 0, 10, 100))).toBe(false);
    expect(plausibleFace(box(0, 0, 0, 0))).toBe(false);
  });
});

describe('tiles', () => {
  const size = { width: 1000, height: 800 };
  it('cover the page, overlap by the given share, stay on the page', () => {
    const tiles = tileRects(size, 2, 2, 0.25);
    expect(tiles).toHaveLength(4);
    expect(Math.min(...tiles.map((t) => t.x))).toBe(0);
    expect(Math.max(...tiles.map((t) => t.x + t.w))).toBeCloseTo(1000);
    expect(Math.max(...tiles.map((t) => t.y + t.h))).toBeCloseTo(800);
    // neighbours share a quarter of a tile
    const [a, b] = tiles;
    expect(a.x + a.w - b.x).toBeCloseTo(a.w * 0.25);
    for (const t of tiles) expect(t.x + t.w).toBeLessThanOrEqual(1000.0001);
  });
  it('one by one is the page', () => {
    expect(tileRects(size, 1, 1, 0.25)).toEqual([box(0, 0, 1000, 800)]);
  });
  it('any 3 x 3 pixel-sized point lies in a tile with its neighbourhood', () => {
    // a 100 px object anywhere fits whole inside at least one tile of a 3 x 3 grid with 25% overlap
    const tiles = tileRects(size, 3, 3, 0.25);
    for (let x = 0; x <= 900; x += 50) {
      for (let y = 0; y <= 700; y += 50) {
        expect(tiles.some((t) => x >= t.x && x + 100 <= t.x + t.w && y >= t.y && y + 100 <= t.y + t.h), `${x},${y}`).toBe(true);
      }
    }
  });
});

describe('barcode scan plan', () => {
  it('searches the full page, then 2 x 2 tiles, then an enlarged copy', () => {
    const plan = barcodeScanPlan({ width: 1200, height: 900 });
    expect(plan.map((p) => p.name)).toEqual(['full', 'tiles', 'upscale']);
    expect(plan[0].regions).toHaveLength(1);
    expect(plan[1].regions).toHaveLength(4);
    expect(plan[2].regions[0].scale).toBe(config.vision.barcode.upscale);
  });
  it('reduces a huge page for the full pass', () => {
    const plan = barcodeScanPlan({ width: 5200, height: 3900 });
    expect(plan[0].regions[0].scale).toBeCloseTo(config.vision.barcode.fullMaxLongEdge / 5200);
  });
  it('enlarges tiles, not the page, when the page is too big to enlarge whole', () => {
    const plan = barcodeScanPlan({ width: 4000, height: 3000 });
    expect(plan[2].regions).toHaveLength(4);
    for (const r of plan[2].regions) expect(Math.max(r.w, r.h) * r.scale).toBeLessThanOrEqual(config.vision.barcode.maxUpscaledLongEdge + 1);
  });
  it('can leave out the enlarged pass (long documents)', () => {
    expect(barcodeScanPlan({ width: 800, height: 600 }, { noUpscale: true }).map((p) => p.name)).toEqual(['full', 'tiles']);
  });
  it('can be limited to the full pass', () => {
    expect(barcodeScanPlan({ width: 800, height: 600 }, { fullPassOnly: true })).toHaveLength(1);
  });
});

describe('face scan plan', () => {
  it('searches the whole page then finer grids on larger pages', () => {
    const big = faceScanPlan({ width: 2000, height: 1500 });
    expect(big.map((s) => s.grid)).toEqual([null, { cols: 2, rows: 2 }, { cols: 3, rows: 3 }, { cols: 4, rows: 4 }]);
    expect(faceScanPlan({ width: 400, height: 300 }).map((s) => s.grid)).toEqual([null]);
  });
  it('skips grids finer than the limit (long scanned PDFs)', () => {
    const plan = faceScanPlan({ width: 2000, height: 1500 }, { maxGrid: 3 });
    expect(plan.map((s) => s.grid)).toEqual([null, { cols: 2, rows: 2 }, { cols: 3, rows: 3 }]);
  });
  it('shrinks regions to at most the tile size and never enlarges them', () => {
    for (const step of faceScanPlan({ width: 2000, height: 1500 })) {
      for (const r of step.regions) {
        expect(r.scale).toBeLessThanOrEqual(1);
        expect(Math.max(r.w, r.h) * r.scale).toBeLessThanOrEqual(config.vision.face.tileMaxEdge + 0.001);
      }
    }
  });
});

describe('code boxes', () => {
  const size = { width: 1000, height: 1000 };
  it('are the corner points grown by 8% of the longer side', () => {
    const b = cornersToBox([{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 250 }, { x: 100, y: 250 }], size)!;
    expect(b.x).toBeCloseTo(84);
    expect(b.w).toBeCloseTo(232);
    expect(b.y).toBeCloseTo(84);
    expect(b.h).toBeCloseTo(182);
  });
  it('work for a tilted code', () => {
    const b = cornersToBox([{ x: 200, y: 100 }, { x: 300, y: 200 }, { x: 200, y: 300 }, { x: 100, y: 200 }], size)!;
    expect(b.x).toBeLessThan(100);
    expect(b.x + b.w).toBeGreaterThan(300);
  });
  it('stay on the page and refuse nothing', () => {
    const b = cornersToBox([{ x: 0, y: 0 }, { x: 50, y: 50 }], size)!;
    expect(b.x).toBe(0);
    expect(b.y).toBe(0);
    expect(cornersToBox([], size)).toBeNull();
    expect(cornersToBox([{ x: NaN, y: 1 }], size)).toBeNull();
  });
  it('found in several passes are merged into one', () => {
    expect(mergeBoxes([box(10, 10, 100, 100), box(14, 12, 100, 100), box(500, 500, 50, 50)])).toHaveLength(2);
  });
});

describe('mapping back to the page', () => {
  it('undoes the region offset and scale', () => {
    expect(toPage(box(50, 20, 10, 10), { x: 100, y: 200, w: 400, h: 400, scale: 0.5 })).toEqual(box(200, 240, 20, 20));
  });
});
