// Geometry for rotated text boxes: convex hull, minimum-area rectangle, unclipping, the bounding rectangle
// of a rotated box, and the affine transform that straightens one. Pure.
import type { BBox } from '../types';

export interface Pt {
  x: number;
  y: number;
}

/** A rectangle at any angle: centre, full width (along the text), full height, rotation in radians (0 = upright, clockwise positive in image coordinates). */
export interface RotRect {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
}

const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Convex hull (Andrew's monotone chain), counter-clockwise in a y-up system (clockwise on screen). */
export function convexHull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length <= 2) return p;
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/** The smallest-area rectangle around the points, with its long side as `w` (text runs along w). */
export function minAreaRect(points: Pt[]): RotRect {
  const hull = convexHull(points);
  if (hull.length === 0) return { cx: 0, cy: 0, w: 0, h: 0, angle: 0 };
  if (hull.length === 1) return { cx: hull[0].x, cy: hull[0].y, w: 0, h: 0, angle: 0 };
  let best: { area: number; cx: number; cy: number; w: number; h: number; angle: number } | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of hull) {
      const u = (q.x - a.x) * ux + (q.y - a.y) * uy;
      const v = -(q.x - a.x) * uy + (q.y - a.y) * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const h = maxV - minV;
    if (!best || w * h < best.area) {
      const mu = (minU + maxU) / 2;
      const mv = (minV + maxV) / 2;
      best = { area: w * h, cx: a.x + mu * ux - mv * uy, cy: a.y + mu * uy + mv * ux, w, h, angle: Math.atan2(uy, ux) };
    }
  }
  if (!best) return { cx: hull[0].x, cy: hull[0].y, w: 0, h: 0, angle: 0 };
  return normaliseRect(best);
}

/** Long side as width, angle within (-90, 90] degrees so text reads left to right. */
export function normaliseRect(r: RotRect): RotRect {
  let { w, h, angle } = r;
  if (h > w) {
    [w, h] = [h, w];
    angle += Math.PI / 2;
  }
  while (angle > Math.PI / 2) angle -= Math.PI;
  while (angle <= -Math.PI / 2) angle += Math.PI;
  return { cx: r.cx, cy: r.cy, w, h, angle };
}

/** The four corners: top-left, top-right, bottom-right, bottom-left of the unrotated rectangle, then rotated. */
export function rectCorners(r: RotRect): [Pt, Pt, Pt, Pt] {
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  const at = (dx: number, dy: number): Pt => ({ x: r.cx + dx * c - dy * s, y: r.cy + dx * s + dy * c });
  return [at(-r.w / 2, -r.h / 2), at(r.w / 2, -r.h / 2), at(r.w / 2, r.h / 2), at(-r.w / 2, r.h / 2)];
}

/** The axis-aligned box around a rotated rectangle (what a mask over it must cover). */
export function rectBounds(r: RotRect): BBox {
  const cs = rectCorners(r);
  const x0 = Math.min(...cs.map((p) => p.x));
  const y0 = Math.min(...cs.map((p) => p.y));
  const x1 = Math.max(...cs.map((p) => p.x));
  const y1 = Math.max(...cs.map((p) => p.y));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** DB "unclip": grow the rectangle outwards by area * ratio / perimeter on every side (the network predicts shrunken text kernels). */
export function unclip(r: RotRect, ratio: number): RotRect {
  const perimeter = 2 * (r.w + r.h);
  if (perimeter <= 0) return r;
  const d = (r.w * r.h * ratio) / perimeter;
  return { ...r, w: r.w + 2 * d, h: r.h + 2 * d };
}

/** Scales a rectangle's centre and size by `k` (tile pixels back to page pixels) and shifts by the tile origin. */
export function mapRect(r: RotRect, k: number, ox: number, oy: number): RotRect {
  return { cx: ox + r.cx * k, cy: oy + r.cy * k, w: r.w * k, h: r.h * k, angle: r.angle };
}

/** Grow a rotated rectangle by absolute padding on each side. */
export function padRect(r: RotRect, padX: number, padY: number): RotRect {
  return { ...r, w: r.w + 2 * padX, h: r.h + 2 * padY };
}

/**
 * The affine transform that maps page coordinates to an upright output image of `outW` x `outH` showing the
 * rectangle (canvas `setTransform(a, b, c, d, e, f)` order). Output (0,0) is the rectangle's top-left corner.
 */
export function straightenTransform(r: RotRect, outW: number, outH: number): [number, number, number, number, number, number] {
  const k = outW / r.w;
  const ky = outH / r.h;
  const c = Math.cos(-r.angle);
  const s = Math.sin(-r.angle);
  // page -> centred -> rotate back by -angle -> shift to top-left -> scale
  const a = c * k;
  const b = s * ky;
  const cc = -s * k;
  const d = c * ky;
  const e = (-r.cx * c + r.cy * s + r.w / 2) * k;
  const f = (-r.cx * s - r.cy * c + r.h / 2) * ky;
  return [a, b, cc, d, e, f];
}

/** Applies a canvas-style transform to a point. */
export function applyTransform(m: [number, number, number, number, number, number], p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Inverse of a canvas-style transform applied to a point (output image -> page). */
export function invertPoint(m: [number, number, number, number, number, number], p: Pt): Pt {
  const det = m[0] * m[3] - m[1] * m[2];
  const x = p.x - m[4];
  const y = p.y - m[5];
  return { x: (m[3] * x - m[2] * y) / det, y: (-m[1] * x + m[0] * y) / det };
}

/** The page-space bounding box of a box given in the straightened output image of `r`. */
export function outputBoxToPage(m: [number, number, number, number, number, number], box: BBox): BBox {
  const pts = [
    invertPoint(m, { x: box.x, y: box.y }),
    invertPoint(m, { x: box.x + box.w, y: box.y }),
    invertPoint(m, { x: box.x + box.w, y: box.y + box.h }),
    invertPoint(m, { x: box.x, y: box.y + box.h }),
  ];
  const x0 = Math.min(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y1 = Math.max(...pts.map((p) => p.y));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
