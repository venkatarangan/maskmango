// Fits the box of a line of text to where its ink is. OCR on a small or soft card sometimes reports a word box
// several times taller than the printing (it takes in a rule line under a number, or the line of text below), or
// one too short for it (the tops and tails of the letters stay uncovered). The ink of the box's own columns says
// where the printing really is: the band of ink rows that holds the box's middle. Pure functions over an ink map.
import type { BBox } from '../types';
import type { Ink } from './ink';
import { toInkBox } from './ink';

export interface SnapOptions {
  /** A row counts as ink when this share of the box's columns is ink. */
  rowShare?: number;
  /** Rows without ink that are still inside one band (page pixels): gaps within letters, accents. */
  gap?: number;
  /** Only boxes taller than this many times the band are trimmed (a little extra height is the usual padding). */
  minExcess?: number;
  /** The band must be at least this share of the box, or the ink is taken for noise and the box is kept. */
  minShare?: number;
  /** How far past the box (as a share of its height) the printing may run and the box grow to take it in. */
  grow?: number;
}

/** The box fitted to the band of ink rows around its middle (cut down, or grown a little); the box itself when it already fits. */
export function snapToInk(box: BBox, ink: Ink, o: SnapOptions = {}): BBox {
  const rowShare = o.rowShare ?? 0.12;
  const minExcess = o.minExcess ?? 1.8;
  const minShare = o.minShare ?? 0.25;
  const grow = o.grow ?? 0.6;
  const inner = toInkBox(ink, box);
  const width = inner.x1 - inner.x0;
  const innerH = inner.y1 - inner.y0;
  if (width < 2 || innerH < 6) return box;
  // the window: the box and, above and below it, room for the printing to run past it
  const room = Math.round(innerH * grow);
  const y0 = Math.max(0, inner.y0 - room);
  const y1 = Math.min(ink.height, inner.y1 + room);
  const height = y1 - y0;
  // the share is of the columns that hold any ink: a box much wider than its printing (loose OCR) must not set the bar
  let inkCols = 0;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (ink.data[(y0 + y) * ink.width + inner.x0 + x]) {
        inkCols++;
        break;
      }
    }
  }
  const rows = new Uint8Array(height);
  const counts = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    let n = 0;
    const base = (y0 + y) * ink.width + inner.x0;
    for (let x = 0; x < width; x++) n += ink.data[base + x];
    counts[y] = n;
    rows[y] = n >= Math.max(1, rowShare * inkCols) ? 1 : 0;
  }
  const gap = Math.max(1, Math.floor((o.gap ?? Math.max(1, (box.h / minExcess) * 0.12)) * ink.scale));
  // bands of ink rows (small gaps inside a band are letters, accents), then the one with the most ink in the middle half of the box
  const bands: { a: number; b: number }[] = [];
  let cur: { a: number; b: number } | null = null;
  for (let y = 0; y < height; y++) {
    if (!rows[y]) continue;
    if (cur && y - cur.b - 1 <= gap) cur.b = y;
    else bands.push((cur = { a: y, b: y }));
  }
  const midA = inner.y0 - y0 + (innerH >> 2);
  const midB = inner.y0 - y0 + ((innerH * 3) >> 2);
  let best = -1;
  let bestScore = 0;
  bands.forEach((band, i) => {
    let score = 0;
    for (let y = Math.max(band.a, midA); y <= Math.min(band.b, midB); y++) score += rows[y];
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  if (best < 0) return box;
  // the edges of the band: the faint rows above and below it (the tops and feet of digits, thin strokes) belong to it too
  let peak = 0;
  for (let y = bands[best].a; y <= bands[best].b; y++) peak = Math.max(peak, counts[y]);
  const faint = peak * 0.25;
  while (bands[best].a > 0 && counts[bands[best].a - 1] >= faint) bands[best].a--;
  while (bands[best].b + 1 < height && counts[bands[best].b + 1] >= faint) bands[best].b++;
  const band = bands[best].b - bands[best].a + 1;
  if (band < innerH * minShare) return box;
  const pad = Math.max(1, Math.round(ink.scale * 0.5));
  const top = Math.max(0, y0 + bands[best].a - pad);
  const bottom = Math.min(ink.height, y0 + bands[best].b + 1 + pad);
  const tooTall = innerH >= band * minExcess;
  // Taller than the box by a good margin is a band that has run into the next line (blur joins them): not trusted.
  const tooShort = (top < inner.y0 - innerH * 0.12 || bottom > inner.y1 + innerH * 0.12) && band <= innerH * 1.7;
  if (!tooTall && !tooShort) return box;
  return { x: box.x, y: top / ink.scale, w: box.w, h: (bottom - top) / ink.scale };
}
