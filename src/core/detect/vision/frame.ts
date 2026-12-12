// Photo frames: ID cards print the photo inside a rectangle (a border, or the edge between the photo and the
// card). When a face sits inside one, masking the whole frame hides hair, ears and shoulders the face box
// misses. Best effort and deliberately simple: look outwards from the face box on each side for the nearest
// line that is a strong edge along most of its length; all four sides must be found.
import { config } from '../../../config';
import type { BBox } from '../types';

export interface Luma {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** Grey levels (0..255) of RGBA pixels. */
export function lumaOf(rgba: Uint8ClampedArray, width: number, height: number): Luma {
  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) data[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  return { data, width, height };
}

type Side = 'left' | 'right' | 'top' | 'bottom';

/** Share of the positions along a line (x fixed for vertical sides, y for horizontal) where grey levels jump across it. */
function edgeShare(img: Luma, side: Side, at: number, from: number, to: number, strength: number): number {
  const { data, width, height } = img;
  let hit = 0;
  let n = 0;
  const vertical = side === 'left' || side === 'right';
  for (let t = Math.max(0, Math.floor(from)); t < Math.min(vertical ? height : width, Math.ceil(to)); t++) {
    const a = vertical ? (at - 1 >= 0 ? data[t * width + at - 1] : null) : at - 1 >= 0 ? data[(at - 1) * width + t] : null;
    const b = vertical ? (at + 1 < width ? data[t * width + at + 1] : null) : at + 1 < height ? data[(at + 1) * width + t] : null;
    if (a === null || b === null) continue;
    n++;
    if (Math.abs(a - b) >= strength) hit++;
  }
  return n ? hit / n : 0;
}

/**
 * The photo frame around `box` (inside `img`, whose coordinates the box shares), or null when no frame is
 * found on all four sides. Each border is looked for within `opts.grow[side === 'top' ? 'up' : side === 'bottom' ? 'down' : side]` times the box's size from it.
 */
export function findFrame(img: Luma, box: BBox, opts = config.vision.scene.face.frame): BBox | null {
  const { width, height } = img;
  const x0 = Math.round(box.x);
  const y0 = Math.round(box.y);
  const x1 = Math.round(box.x + box.w);
  const y1 = Math.round(box.y + box.h);

  const search = (side: Side): number | null => {
    const step = side === 'left' || side === 'top' ? -1 : 1;
    const start = side === 'left' ? x0 : side === 'right' ? x1 : side === 'top' ? y0 : y1;
    const reach = Math.round((side === 'left' || side === 'right' ? box.w : box.h) * opts.grow[side === 'top' ? 'up' : side === 'bottom' ? 'down' : side]);
    const [from, to] = side === 'left' || side === 'right' ? [y0, y1] : [x0, x1];
    // From a few pixels INSIDE the box: a mask grown for hair can already overshoot a tight photo border.
    for (let d = -3; d <= reach; d++) {
      const at = start + step * d;
      if (at < 1 || at >= (side === 'left' || side === 'right' ? width : height) - 1) return null;
      if (edgeShare(img, side, at, from, to, opts.edgeStrength) >= opts.edgeShare) return at;
    }
    return null;
  };

  const left = search('left');
  const right = search('right');
  const top = search('top');
  const bottom = search('bottom');
  if (left === null || right === null || top === null || bottom === null) return null;
  // Each side is the line where the edge was met, which can still be photo (on the right and bottom it is the photo's
  // last column and row). Take that line and one more on every side: a pixel of border is harmless, one of photo is not.
  return { x: left - 1, y: top - 1, w: right - left + 3, h: bottom - top + 3 };
}
