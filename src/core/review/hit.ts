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
/** Distance from a point to a rect's edge; 0 when the point is inside (or on the edge). */
export function edgeDistance(r: IntRectLike, x: number, y: number): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.w));
  const dy = Math.max(r.y - y, 0, y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

/**
 * The mask under the point (page pixels), or null. A point inside several masks picks a hand-drawn one
 * over a detected one, and the smaller over the larger (so a small mask inside a big address stays
 * reachable). `slop` (fingers and pens only; pass 0 for a mouse) lets a point just outside count too:
 * a mask the point is inside always beats one it is only near, and among near ones the nearest edge
 * wins, the smaller area breaking ties.
 */
export function hitTest(targets: HitTarget[], x: number, y: number, slop = 0): number | null {
  let inside: HitTarget | null = null;
  let near: { t: HitTarget; d: number } | null = null;
  for (const t of targets) {
    const d = edgeDistance(t.rect, x, y);
    if (d === 0) {
      if (!inside || (t.manual && !inside.manual) || (t.manual === inside.manual && area(t.rect) < area(inside.rect))) inside = t;
    } else if (slop > 0 && d <= slop && (!near || d < near.d - 1e-9 || (Math.abs(d - near.d) <= 1e-9 && area(t.rect) < area(near.t.rect)))) {
      near = { t, d };
    }
  }
  return inside ? inside.id : near ? near.t.id : null;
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

/** Distance between two points. */
export const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** A pointer gesture that moved more than `threshold` (screen pixels) from where it started is a drag, otherwise a tap. */
export const isDrag = (movedPx: number, threshold: number) => movedPx > threshold;

/** Zoom after a pinch: the zoom at the start times the change in finger distance, kept inside [min, max]. */
export function pinchZoom(startZoom: number, startDistance: number, distanceNow: number, min: number, max: number): number {
  if (startDistance <= 0) return startZoom;
  return Math.min(max, Math.max(min, startZoom * (distanceNow / startDistance)));
}

/** A box moved by (dx, dy), kept inside the page. */
export function moveBox(b: BBox, dx: number, dy: number, bounds: { width: number; height: number }): BBox {
  return { ...b, x: Math.max(0, Math.min(bounds.width - b.w, b.x + dx)), y: Math.max(0, Math.min(bounds.height - b.h, b.y + dy)) };
}

/** A box with its right and bottom edges moved by (dw, dh), at least `min` wide and tall, kept inside the page. */
export function resizeBox(b: BBox, dw: number, dh: number, bounds: { width: number; height: number }, min: number): BBox {
  return { ...b, w: Math.max(min, Math.min(bounds.width - b.x, b.w + dw)), h: Math.max(min, Math.min(bounds.height - b.y, b.h + dh)) };
}
