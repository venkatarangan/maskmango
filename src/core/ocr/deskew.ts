// Deskew for OCR. A phone photo or a scan taken a few degrees off makes Tesseract lose lines (its line finder
// expects level text), so the page is estimated for its dominant text angle and the OCR copy is rotated level
// first. Only the OCR copy is rotated: the export raster is never touched, and the word boxes OCR reports on the
// rotated copy are mapped back onto the original page as axis-aligned boxes (a little larger than the words).
// Pure functions over grey pixels, tested in Node.
import type { BBox } from '../detect/types';

export interface GreyImage {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** Longest side the angle search works at: text lines are still lines at this size, and the search is quick. */
const WORK_LONG_EDGE = 900;
/** The search range in degrees (a scan or photo further off than this is not a "slightly crooked" page). */
export const MAX_SKEW = 8;
/** Below this the page is left as it is: the rotation would blur the pixels for no gain. */
export const MIN_SKEW = 0.3;

/** Box-average reduction to at most `longEdge` pixels. */
export function reduceGrey(g: GreyImage, longEdge = WORK_LONG_EDGE): GreyImage {
  const k = Math.min(1, longEdge / Math.max(g.width, g.height));
  if (k >= 1) return g;
  const w = Math.max(1, Math.round(g.width * k));
  const h = Math.max(1, Math.round(g.height * k));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / k);
    const y1 = Math.max(y0 + 1, Math.min(g.height, Math.floor((y + 1) / k)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / k);
      const x1 = Math.max(x0 + 1, Math.min(g.width, Math.floor((x + 1) / k)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += g.data[yy * g.width + xx];
      out[y * w + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return { data: out, width: w, height: h };
}

/** Dark pixels (ink) as x, y pairs: a pixel clearly darker than the mean of its neighbourhood. */
function inkPoints(g: GreyImage, maxPoints = 160_000): Int32Array {
  const { width, height, data } = g;
  const half = Math.max(6, Math.round(Math.min(width, height) / 14));
  const W = width + 1;
  const integral = new Float64Array(W * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[y * width + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const pts: number[] = [];
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const mean = (integral[y1 * W + x1] - integral[y0 * W + x1] - integral[y1 * W + x0] + integral[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
      if (data[y * width + x] < mean - 14) pts.push(x, y);
    }
  }
  if (pts.length / 2 <= maxPoints) return Int32Array.from(pts);
  const step = Math.ceil(pts.length / 2 / maxPoints);
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 2 * step) out.push(pts[i], pts[i + 1]);
  return Int32Array.from(out);
}

/** How "line-like" the ink is when the page is levelled by `deg`: the sum of squared row counts (peaky rows = text lines). */
function rowSharpness(pts: Int32Array, height: number, width: number, deg: number): number {
  const t = Math.tan((deg * Math.PI) / 180);
  const pad = Math.ceil(Math.abs(t) * width) + 2;
  const bins = new Float64Array(height + 2 * pad + 2);
  for (let i = 0; i < pts.length; i += 2) bins[Math.round(pts[i + 1] - pts[i] * t) + pad]++;
  let s = 0;
  for (let i = 0; i < bins.length; i++) s += bins[i] * bins[i];
  return s;
}

export interface SkewEstimate {
  /** Degrees the text slopes DOWN to the right (positive = clockwise on screen). 0 when the page is level or has no lines. */
  angle: number;
  /** Sharpness of the best angle relative to the unrotated page (1 = no better). */
  gain: number;
}

/**
 * The dominant text angle of a page in degrees, from a projection profile: levelled text puts its ink in few,
 * tall rows, so the angle that maximises the squared row counts is the text's angle. Coarse search over +-8
 * degrees in half-degree steps, refined to a tenth. Returns 0 when nothing is clearly better than the page as is.
 */
export function estimateSkew(source: GreyImage): SkewEstimate {
  const g = reduceGrey(source);
  if (g.width < 40 || g.height < 40) return { angle: 0, gain: 1 };
  const pts = inkPoints(g);
  if (pts.length / 2 < 400) return { angle: 0, gain: 1 };
  const base = rowSharpness(pts, g.height, g.width, 0);
  let best = 0;
  let bestScore = base;
  for (let a = -MAX_SKEW; a <= MAX_SKEW + 1e-9; a += 0.5) {
    const s = rowSharpness(pts, g.height, g.width, a);
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  const centre = best;
  for (let a = centre - 0.4; a <= centre + 0.4 + 1e-9; a += 0.1) {
    const s = rowSharpness(pts, g.height, g.width, a);
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  const gain = bestScore / Math.max(1, base);
  // Photos and cards with big pictures have weak rows: demand a clear win before turning anything.
  if (Math.abs(best) < MIN_SKEW || gain < 1.04) return { angle: 0, gain };
  return { angle: Math.round(best * 10) / 10, gain };
}

/** The geometry of rotating a w x h picture level by `angle` (see estimateSkew), and of mapping boxes back. */
export interface Levelling {
  /** Size of the rotated canvas. */
  width: number;
  height: number;
  /** The angle that was estimated (the picture is turned by -angle). */
  angle: number;
  /** A box on the rotated canvas as the smallest upright box around it on the original picture. */
  back(box: BBox): BBox;
}

export function levelling(width: number, height: number, angle: number): Levelling {
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const W = Math.ceil(width * Math.abs(cos) + height * Math.abs(sin));
  const H = Math.ceil(width * Math.abs(sin) + height * Math.abs(cos));
  return {
    width: W,
    height: H,
    angle,
    back(box) {
      // p = R(angle) (q - centre') + centre, R(a) = [cos -sin; sin cos] in y-down pixels
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [qx, qy] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) {
        const dx = qx - W / 2;
        const dy = qy - H / 2;
        xs.push(cos * dx - sin * dy + width / 2);
        ys.push(sin * dx + cos * dy + height / 2);
      }
      const x0 = Math.max(0, Math.min(...xs));
      const y0 = Math.max(0, Math.min(...ys));
      const x1 = Math.min(width, Math.max(...xs));
      const y1 = Math.min(height, Math.max(...ys));
      return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
    },
  };
}
