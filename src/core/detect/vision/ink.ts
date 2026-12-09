// Ink analysis on a reduced grey copy of the page, for the things OCR does not see: handwriting, lines of
// script it cannot read (Indian scripts without their language file), the blocks next to an address.
// Everything here works on plain arrays in "ink space" (the page scaled by `scale`) and returns page
// coordinates, so it is tested in Node without a browser.
import type { BBox } from '../types';

export interface Ink {
  width: number;
  height: number;
  /** 1 where there is ink (dark strokes on a lighter background). */
  data: Uint8Array;
  /** Ink pixels per page pixel. */
  scale: number;
}

/**
 * Ink = darker than the average of its neighbourhood by `contrast` grey levels. A moving average (an
 * integral image) copes with coloured cards and shaded photos; the inside of a big dark area is not ink.
 */
export function adaptiveInk(luma: ArrayLike<number>, width: number, height: number, scale: number, window = 0, contrast = 24): Ink {
  const half = Math.max(7, (window || Math.round(width / 40)) >> 1);
  const W = width + 1;
  const integral = new Float64Array(W * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += luma[y * width + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const sum = integral[y1 * W + x1] - integral[y0 * W + x1] - integral[y1 * W + x0] + integral[y0 * W + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      if (luma[y * width + x] < mean - contrast) data[y * width + x] = 1;
    }
  }
  return { width, height, data, scale };
}

/** A page box as a clamped integer box in ink space. */
export function toInkBox(ink: Ink, b: BBox): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.max(0, Math.floor(b.x * ink.scale)),
    y0: Math.max(0, Math.floor(b.y * ink.scale)),
    x1: Math.min(ink.width, Math.ceil((b.x + b.w) * ink.scale)),
    y1: Math.min(ink.height, Math.ceil((b.y + b.h) * ink.scale)),
  };
}

/** Removes the ink inside page boxes (text OCR already read, QR codes, faces), grown by `pad` page pixels. */
export function clearBoxes(ink: Ink, boxes: BBox[], pad = 0): Ink {
  const data = Uint8Array.from(ink.data);
  for (const b of boxes) {
    const r = toInkBox(ink, { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad });
    for (let y = r.y0; y < r.y1; y++) data.fill(0, y * ink.width + r.x0, y * ink.width + r.x1);
  }
  return { ...ink, data };
}

export interface Component {
  /** Ink-space bounding box (x1, y1 exclusive). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pixels: number;
}

/** 8-connected components of the ink inside an ink-space window. */
export function components(ink: Ink, win: { x0: number; y0: number; x1: number; y1: number }): Component[] {
  const { width, data } = ink;
  const seen = new Uint8Array(ink.width * ink.height);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let y = win.y0; y < win.y1; y++) {
    for (let x = win.x0; x < win.x1; x++) {
      const start = y * width + x;
      if (!data[start] || seen[start]) continue;
      const c: Component = { x0: x, y0: y, x1: x + 1, y1: y + 1, pixels: 0 };
      seen[start] = 1;
      stack.push(start);
      while (stack.length) {
        const p = stack.pop()!;
        const px = p % width;
        const py = (p - px) / width;
        c.pixels++;
        if (px < c.x0) c.x0 = px;
        if (py < c.y0) c.y0 = py;
        if (px + 1 > c.x1) c.x1 = px + 1;
        if (py + 1 > c.y1) c.y1 = py + 1;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx < win.x0 || nx >= win.x1 || ny < win.y0 || ny >= win.y1) continue;
            const q = ny * width + nx;
            if (data[q] && !seen[q]) {
              seen[q] = 1;
              stack.push(q);
            }
          }
        }
      }
      out.push(c);
    }
  }
  return out;
}

const pageBox = (ink: Ink, x0: number, y0: number, x1: number, y1: number): BBox => ({ x: x0 / ink.scale, y: y0 / ink.scale, w: (x1 - x0) / ink.scale, h: (y1 - y0) / ink.scale });

export interface InkLineOptions {
  /** A row counts as inked when this share of the band's width (at least 2 pixels) has ink. */
  minRowShare: number;
  /** Lines shorter than this many page pixels are specks, not text. */
  minHeight: number;
  /** ...and taller than this are pictures. */
  maxHeight: number;
  /** Rows without ink up to this many page pixels do not split a line (accents, vowel signs above and below). */
  gap: number;
}

/**
 * Lines of text-like ink inside a page box, top to bottom: runs of rows that carry ink across the band, each
 * with the horizontal extent of its ink. Does not read anything: it only says where script is.
 */
export function inkLines(ink: Ink, band: BBox, opts: InkLineOptions): BBox[] {
  const r = toInkBox(ink, band);
  if (r.x1 - r.x0 < 4 || r.y1 - r.y0 < 2) return [];
  const bandW = r.x1 - r.x0;
  const need = Math.max(2, Math.round(bandW * opts.minRowShare));
  const gap = Math.max(1, Math.round(opts.gap * ink.scale));
  const rows: boolean[] = [];
  for (let y = r.y0; y < r.y1; y++) {
    let n = 0;
    for (let x = r.x0; x < r.x1; x++) n += ink.data[y * ink.width + x];
    rows.push(n >= need);
  }
  const runs: [number, number][] = [];
  let start = -1;
  let last = -1;
  rows.forEach((on, i) => {
    if (on) {
      if (start < 0) start = i;
      last = i;
    } else if (start >= 0 && i - last > gap) {
      runs.push([start, last + 1]);
      start = -1;
    }
  });
  if (start >= 0) runs.push([start, last + 1]);
  const out: BBox[] = [];
  for (const [a, b] of runs) {
    const h = (b - a) / ink.scale;
    if (h < opts.minHeight || h > opts.maxHeight) continue;
    let x0 = Infinity;
    let x1 = -Infinity;
    for (let x = r.x0; x < r.x1; x++) {
      let n = 0;
      for (let y = r.y0 + a; y < r.y0 + b; y++) n += ink.data[y * ink.width + x];
      if (n >= 1) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x + 1);
      }
    }
    if (x1 > x0) out.push(pageBox(ink, x0, r.y0 + a, x1, r.y0 + b));
  }
  return out;
}

export interface SignatureOptions {
  maxHeightFactor: number;
  maxWidthFactor: number;
  minInkShare: number;
  minInkPixels: number;
}

/**
 * The handwriting next to a "Signature" label: connected ink in the room to the right of it, or above it,
 * that is not text OCR read. Straight rules (a line to sign on) do not count. Null when there is none.
 * The search is bounded: about `maxHeightFactor` label heights tall by `maxWidthFactor` label widths wide.
 */
export function signatureBox(ink: Ink, label: BBox, page: { width: number; height: number }, opts: SignatureOptions): BBox | null {
  const h = label.h;
  const w = Math.max(label.w, h * 3);
  const regions: BBox[] = [
    { x: label.x + label.w + h * 0.3, y: label.y + label.h / 2 - (opts.maxHeightFactor * h) / 2, w: opts.maxWidthFactor * w, h: opts.maxHeightFactor * h },
    { x: label.x - w * 0.25, y: label.y - opts.maxHeightFactor * h - h * 0.1, w: opts.maxWidthFactor * w, h: opts.maxHeightFactor * h },
  ].map((b) => {
    const x0 = Math.max(0, b.x);
    const y0 = Math.max(0, b.y);
    return { x: x0, y: y0, w: Math.min(page.width, b.x + b.w) - x0, h: Math.min(page.height, b.y + b.h) - y0 };
  });
  let best: { box: BBox; pixels: number } | null = null;
  for (const region of regions) {
    if (region.w < h || region.h < h) continue;
    const win = toInkBox(ink, region);
    const minSide = Math.max(2, Math.round(h * ink.scale * 0.25));
    const kept = components(ink, win).filter((c) => {
      const cw = c.x1 - c.x0;
      const ch = c.y1 - c.y0;
      if (c.pixels < 6) return false;
      if (ch <= 3 && cw > ch * 8) return false; // a ruled line
      if (cw <= 3 && ch > cw * 8) return false; // a vertical rule or a frame edge
      return Math.max(cw, ch) >= minSide;
    });
    if (!kept.length) continue;
    const pixels = kept.reduce((n, c) => n + c.pixels, 0);
    const x0 = Math.min(...kept.map((c) => c.x0));
    const y0 = Math.min(...kept.map((c) => c.y0));
    const x1 = Math.max(...kept.map((c) => c.x1));
    const y1 = Math.max(...kept.map((c) => c.y1));
    const box = pageBox(ink, x0, y0, x1, y1);
    const share = pixels / Math.max(1, (win.x1 - win.x0) * (win.y1 - win.y0));
    if (pixels < opts.minInkPixels || share < opts.minInkShare) continue;
    if (!best || pixels > best.pixels) best = { box, pixels };
  }
  return best ? best.box : null;
}
