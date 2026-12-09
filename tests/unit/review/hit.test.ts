import { describe, expect, it } from 'vitest';
import { dragBox, hitTest, type HitTarget } from '../../../src/core/review/hit';
import { exactRect } from '../../../src/core/redact';
import { ReviewModel } from '../../../src/core/review/model';
import { pageRects } from '../../../src/core/review/rects';
import type { Word } from '../../../src/core/detect/types';

const t = (id: number, x: number, y: number, w: number, h: number, manual = false): HitTarget => ({ id, rect: { x, y, w, h }, manual });

describe('hitTest', () => {
  it('finds the mask under a point, and null elsewhere (edges count)', () => {
    const targets = [t(1, 10, 10, 100, 20), t(2, 10, 50, 100, 20)];
    expect(hitTest(targets, 50, 20)).toBe(1);
    expect(hitTest(targets, 50, 60)).toBe(2);
    expect(hitTest(targets, 10, 10)).toBe(1);
    expect(hitTest(targets, 110, 30)).toBe(1);
    expect(hitTest(targets, 50, 40)).toBeNull();
    expect(hitTest([], 5, 5)).toBeNull();
  });
  it('prefers a drawn box over a detected one, and the smaller over the larger', () => {
    const big = t(1, 0, 0, 200, 200);
    const small = t(2, 50, 50, 20, 20);
    const drawn = t(3, 40, 40, 100, 100, true);
    expect(hitTest([big, small], 55, 55)).toBe(2);
    expect(hitTest([small, big], 55, 55)).toBe(2);
    expect(hitTest([big, small, drawn], 55, 55)).toBe(3);
    expect(hitTest([big, small, drawn], 5, 5)).toBe(1);
  });
  it('slop widens every target, for fingers', () => {
    const targets = [t(1, 100, 100, 50, 10)];
    expect(hitTest(targets, 97, 95)).toBeNull();
    expect(hitTest(targets, 97, 95, 6)).toBe(1);
    expect(hitTest(targets, 80, 95, 6)).toBeNull();
  });
});

describe('dragBox (manual box creation)', () => {
  const page = { width: 500, height: 400 };
  it('makes a box from either diagonal', () => {
    const box = { x: 10, y: 20, w: 100, h: 50 };
    expect(dragBox({ x: 10, y: 20 }, { x: 110, y: 70 }, page, 6)).toEqual(box);
    expect(dragBox({ x: 110, y: 70 }, { x: 10, y: 20 }, page, 6)).toEqual(box);
    expect(dragBox({ x: 110, y: 20 }, { x: 10, y: 70 }, page, 6)).toEqual(box);
  });
  it('is at least min in both directions, otherwise it was a tap or a slip', () => {
    expect(dragBox({ x: 10, y: 10 }, { x: 15, y: 100 }, page, 6)).toBeNull();
    expect(dragBox({ x: 10, y: 10 }, { x: 100, y: 15 }, page, 6)).toBeNull();
    expect(dragBox({ x: 10, y: 10 }, { x: 16, y: 16 }, page, 6)).toEqual({ x: 10, y: 10, w: 6, h: 6 });
    expect(dragBox({ x: 10, y: 10 }, { x: 10, y: 10 }, page, 6)).toBeNull();
  });
  it('is kept inside the page', () => {
    expect(dragBox({ x: 450, y: 350 }, { x: 900, y: 900 }, page, 6)).toEqual({ x: 450, y: 350, w: 50, h: 50 });
    expect(dragBox({ x: -30, y: -30 }, { x: 40, y: 40 }, page, 6)).toEqual({ x: 0, y: 0, w: 40, h: 40 });
    expect(dragBox({ x: 600, y: 10 }, { x: 900, y: 80 }, page, 6)).toBeNull();
  });
});

describe('pageRects: what the viewer, the export and the check all use', () => {
  const words: Word[] = [
    { id: 1, text: 'Test', bbox: { x: 100, y: 100, w: 40, h: 20 }, line: 0 },
    { id: 2, text: 'Person', bbox: { x: 150, y: 100, w: 60, h: 20 }, line: 0 },
  ];
  const style = { paddingRatio: 0.15, minPaddingPx: 3 };
  const size = { width: 500, height: 400 };

  it('pads a detected finding (one rect per line) but masks a drawn box exactly as drawn', () => {
    const m = new ReviewModel([size], [[{ category: 'name', wordIds: [1, 2], source: 'label', confidence: 0.8 }]]);
    const drawn = m.addManual(0, { x: 300.4, y: 200.2, w: 50.2, h: 30.1 })!;
    const rects = pageRects(m.items(0), words, style, size);
    const auto = rects.find((r) => !r.manual)!;
    expect(auto.rect).toEqual({ x: 97, y: 97, w: 116, h: 26 }); // 110 wide + 3px each side
    const manual = rects.find((r) => r.itemId === drawn.id)!;
    expect(manual.rect).toEqual(exactRect({ x: 300.4, y: 200.2, w: 50.2, h: 30.1 }, size));
    expect(manual.rect).toEqual({ x: 300, y: 200, w: 51, h: 31 });
  });
  it('lists switched-off items too (marked), so the viewer can outline them', () => {
    const m = new ReviewModel([size], [[{ category: 'name', wordIds: [1], source: 'label', confidence: 0.8 }]]);
    m.toggleItem(0, m.items(0)[0].id);
    const rects = pageRects(m.items(0), words, style, size);
    expect(rects).toHaveLength(1);
    expect(rects[0].enabled).toBe(false);
  });
});
