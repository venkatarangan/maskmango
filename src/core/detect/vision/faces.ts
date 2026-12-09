// Face masks. Detection is the scene engine's (YuNet over a tile pyramid, scene/faceScan.ts); this file turns a
// detected face box into the mask: the box grown for hair and chin, or the whole photo frame when the face sits in
// an ID card's photo rectangle.
import { config } from '../../../config';
import { context2d, type AnyCanvas } from '../../canvas';
import type { BBox } from '../types';
import { findFrame, lumaOf } from './frame';
import { area, clampBox, expandFace } from './geometry';

/** The mask for a face: its box grown for hair and chin, or the whole photo frame when it sits in one. */
export function faceMask(page: AnyCanvas, face: BBox): BBox {
  const size = { width: page.width, height: page.height };
  const mask = expandFace(face, size);
  try {
    // Look for a frame in a window around the mask, in page pixels (no scaling: frames are crisp lines).
    const grow = config.vision.scene.face.frame.grow;
    const win = clampBox({ x: mask.x - mask.w * grow.left, y: mask.y - mask.h * grow.up, w: mask.w * (1 + grow.left + grow.right), h: mask.h * (1 + grow.up + grow.down) }, size);
    const x = Math.floor(win.x);
    const y = Math.floor(win.y);
    const w = Math.max(1, Math.ceil(win.w));
    const h = Math.max(1, Math.ceil(win.h));
    const img = context2d(page, { willReadFrequently: true }).getImageData(x, y, w, h);
    const frame = findFrame(lumaOf(img.data, w, h), { x: mask.x - x, y: mask.y - y, w: mask.w, h: mask.h });
    if (!frame) return mask;
    const framed = clampBox({ x: frame.x + x, y: frame.y + y, w: frame.w, h: frame.h }, size);
    // A frame is believable when it is a modest step up from the mask, not a big part of the page.
    if (area(framed) > area(mask) * config.vision.scene.face.frame.maxArea) return mask;
    const x0 = Math.min(mask.x, framed.x);
    const y0 = Math.min(mask.y, framed.y);
    return { x: x0, y: y0, w: Math.max(mask.x + mask.w, framed.x + framed.w) - x0, h: Math.max(mask.y + mask.h, framed.y + framed.h) - y0 };
  } catch {
    return mask;
  }
}
