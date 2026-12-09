import { describe, expect, it } from 'vitest';
import { distance, dragBox, edgeDistance, hitTest, isDrag, moveBox, pinchZoom, resizeBox, type HitTarget } from '../../../src/core/review/hit';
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

describe('hitTest: slop for fingers and pens only, nearest edge wins', () => {
  const targets = [t(1, 100, 100, 50, 10)];
  it('a mouse (no slop) does not reach a mask 3 px away', () => {
    expect(hitTest(targets, 97, 105)).toBeNull();
    expect(hitTest(targets, 97, 105, 0)).toBeNull();
    expect(hitTest(targets, 100, 105)).toBe(1); // the edge itself is inside
  });
  it('with slop, a point just outside counts; the circle is measured to the edge', () => {
    expect(hitTest(targets, 97, 105, 4)).toBe(1);
    expect(hitTest(targets, 95, 105, 4)).toBeNull();
    expect(edgeDistance(targets[0].rect, 97, 95)).toBeCloseTo(Math.hypot(3, 5));
    expect(edgeDistance(targets[0].rect, 120, 105)).toBe(0);
  });
  it('picks the box with the nearest edge among several in reach, the smaller area on a tie', () => {
    const near = t(1, 100, 100, 40, 10); // 2 px to the left of the tap
    const far = t(2, 0, 100, 96, 10); // 4 px to the left of the tap... and bigger
    expect(hitTest([far, near], 98 - 0, 105, 6)).toBe(1);
    expect(hitTest([near, far], 98, 105, 6)).toBe(1);
    const a = t(3, 100, 100, 100, 100); // equally near (both 3 px to the right of x=97): the smaller wins
    const b = t(4, 100, 100, 20, 20);
    expect(hitTest([a, b], 97, 110, 5)).toBe(4);
    expect(hitTest([b, a], 97, 110, 5)).toBe(4);
  });
  it('inside beats nearby: a tap inside a big box is not stolen by a small neighbour just outside', () => {
    const big = t(1, 0, 0, 300, 100);
    const smallNeighbour = t(2, 140, 100, 20, 10); // starts 1 px below the big box's bottom edge
    expect(hitTest([big, smallNeighbour], 150, 99, 6)).toBe(1);
    expect(hitTest([smallNeighbour, big], 150, 99, 6)).toBe(1);
  });
});

describe('gesture helpers', () => {
  it('a move of more than the threshold is a drag, anything up to it a tap', () => {
    expect(isDrag(6, 6)).toBe(false);
    expect(isDrag(6.1, 6)).toBe(true);
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
  it('pinchZoom follows the finger distance and stays inside its limits', () => {
    expect(pinchZoom(1, 100, 200, 1, 4)).toBe(2);
    expect(pinchZoom(2, 100, 50, 1, 4)).toBe(1);
    expect(pinchZoom(1, 100, 10, 1, 4)).toBe(1);
    expect(pinchZoom(3, 100, 900, 1, 4)).toBe(4);
    expect(pinchZoom(2, 0, 50, 1, 4)).toBe(2);
  });
  it('moveBox and resizeBox keep a keyboard-drawn box inside the page', () => {
    const page = { width: 500, height: 400 };
    expect(moveBox({ x: 10, y: 10, w: 100, h: 50 }, -50, -50, page)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(moveBox({ x: 10, y: 10, w: 100, h: 50 }, 1000, 1000, page)).toEqual({ x: 400, y: 350, w: 100, h: 50 });
    expect(resizeBox({ x: 450, y: 10, w: 40, h: 50 }, 100, 0, page, 4)).toEqual({ x: 450, y: 10, w: 50, h: 50 });
    expect(resizeBox({ x: 10, y: 10, w: 40, h: 50 }, -100, -100, page, 4)).toEqual({ x: 10, y: 10, w: 4, h: 4 });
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
