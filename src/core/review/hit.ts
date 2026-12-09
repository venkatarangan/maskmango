// Pointer geometry for the review viewer: which mask is under a point, and what box a drag makes.
import type { BBox } from '../detect/types';

export interface IntRectLike {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HitTarget {
  id: number;
  rect: IntRectLike;
  manual: boolean;
}

const area = (r: IntRectLike) => r.w * r.h;
const contains = (r: IntRectLike, x: number, y: number, slop: number) => x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop;

/**
 * The mask under the point (page pixels), or null. When several overlap, a hand-drawn one wins over a
 * detected one, and the smaller one over the larger (so a small mask inside a big address stays
 * reachable). `slop` widens every target a little, for fingers.
 */
export function hitTest(targets: HitTarget[], x: number, y: number, slop = 0): number | null {
  let best: HitTarget | null = null;
  for (const t of targets) {
    if (!contains(t.rect, x, y, slop)) continue;
    if (!best || (t.manual && !best.manual) || (t.manual === best.manual && area(t.rect) < area(best.rect))) best = t;
  }
  return best ? best.id : null;
}

/**
 * The box a drag from `a` to `b` draws (either corner first), kept inside the page; null when it is
 * smaller than `min` in either direction (a tap or a slip).
 */
export function dragBox(a: { x: number; y: number }, b: { x: number; y: number }, bounds: { width: number; height: number }, min: number): BBox | null {
  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  const x0 = clamp(Math.min(a.x, b.x), bounds.width);
  const x1 = clamp(Math.max(a.x, b.x), bounds.width);
  const y0 = clamp(Math.min(a.y, b.y), bounds.height);
  const y1 = clamp(Math.max(a.y, b.y), bounds.height);
  if (x1 - x0 < min || y1 - y0 < min) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
