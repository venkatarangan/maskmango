// What a digital PDF page shows that its text layer does not say: text drawn as shapes, typed annotations, small
// pictures. Everything already readable is erased from a copy of the page, and what ink is left is read by OCR.
// A page of ordinary text leaves nothing behind, so it costs no OCR.
import { config } from '../../config';
import type { BBox } from '../detect/types';

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** A box to erase for a word the app can already read: grown, because text-layer boxes miss descenders and accents. */
export function erasureBox(b: BBox): BBox {
  const px = b.h * 0.25 + 2;
  const py = b.h * 0.3 + 2;
  return { x: b.x - px, y: b.y - py, w: b.w + 2 * px, h: b.h + 2 * py };
}

/**
 * Areas of a page raster that hold something letter-like. It looks for edges (so a filled banner counts only for what
 * is printed on it), throws away long straight ones (rules, table borders, the sides of boxes) and groups the rest.
 * Specks and slivers are dropped. Boxes come back with a margin, clipped to the page.
 */
export function inkRegions(img: Pixels): BBox[] {
  const o = config.ocr.pdfLeftover;
  const { data, width: W, height: H } = img;
  const grey = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < grey.length; i++, p += 4) grey[i] = (data[p] * 3 + data[p + 1] * 6 + data[p + 2]) / 10;

  const edge = new Uint8Array(W * H);
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      if (Math.abs(grey[i] - grey[i + 1]) > o.edge || Math.abs(grey[i] - grey[i + W]) > o.edge) edge[i] = 1;
    }
  }

  // long straight runs, found on the untouched edges in both directions before any are cleared
  const long = new Uint8Array(W * H);
  const clearRuns = (lines: number, length: number, at: (line: number, k: number) => number) => {
    for (let line = 0; line < lines; line++) {
      let start = 0;
      for (let k = 0; k <= length; k++) {
        if (k < length && edge[at(line, k)]) continue;
        if (k - start > o.longRun) for (let j = start; j < k; j++) long[at(line, j)] = 1;
        start = k + 1;
      }
    }
  };
  clearRuns(H, W, (y, x) => y * W + x);
  clearRuns(W, H, (x, y) => y * W + x);

  const C = o.cell;
  const cols = Math.ceil(W / C);
  const rows = Math.ceil(H / C);
  const count = new Uint16Array(cols * rows);
  const x0 = new Int32Array(cols * rows).fill(W);
  const y0 = new Int32Array(cols * rows).fill(H);
  const x1 = new Int32Array(cols * rows);
  const y1 = new Int32Array(cols * rows);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!edge[i] || long[i]) continue;
      const c = Math.floor(y / C) * cols + Math.floor(x / C);
      count[c]++;
      if (x < x0[c]) x0[c] = x;
      if (x + 1 > x1[c]) x1[c] = x + 1;
      if (y < y0[c]) y0[c] = y;
      if (y + 1 > y1[c]) y1[c] = y + 1;
    }
  }

  const seen = new Uint8Array(cols * rows);
  const out: BBox[] = [];
  for (let start = 0; start < count.length; start++) {
    if (seen[start] || count[start] < o.minCellEdges) continue;
    seen[start] = 1;
    const stack = [start];
    let left = W;
    let top = H;
    let right = 0;
    let bottom = 0;
    while (stack.length) {
      const c = stack.pop()!;
      left = Math.min(left, x0[c]);
      top = Math.min(top, y0[c]);
      right = Math.max(right, x1[c]);
      bottom = Math.max(bottom, y1[c]);
      const cx = c % cols;
      const cy = (c - cx) / cols;
      // one empty cell sideways is a space between words, so it still joins
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (seen[n] || count[n] < o.minCellEdges) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (right - left < o.minWidth || bottom - top < o.minHeight) continue;
    const x = Math.max(0, left - o.pad);
    const y = Math.max(0, top - o.pad);
    out.push({ x, y, w: Math.min(W, right + o.pad) - x, h: Math.min(H, bottom + o.pad) - y });
  }
  return out;
}
