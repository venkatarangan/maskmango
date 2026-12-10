// Finds WHERE QR codes and barcodes are without decoding them. A decoder (zxing) needs a clean, sharp, big enough
// code; a small blurry scan or a phone photo of a card often fails it although a person sees the code at once.
// The position is all masking needs, so this looks for what makes a code a code:
//   - QR: the three finder squares, whose row and column cut is dark:light:dark:light:dark = 1:1:3:1:1 at any
//     scale. Two or three aligned finders give the code's square. When they are too blurred to be found, a
//     fallback looks for a dense, roughly square, two-tone (black and white, not photographic) patch.
//   - 1D barcodes and PDF417: a patch of parallel bars, i.e. strong change along one direction and almost none
//     along the other, with the same bar pattern repeating row after row.
// Pure functions over a grey raster (plain arrays), tested in Node. Text blocks have line gaps and photos have
// mid-tones and no square modules, which is how they are told apart.
import type { BBox } from '../types';
import { area, containment, intersection } from './geometry';

export interface Grey {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

export interface CodeBoxes {
  qr: BBox[];
  bars: BBox[];
}

export interface LocateOptions {
  /** Also look for dense two-tone square patches (only where a code is expected: on a recognised ID). */
  fallback?: boolean;
  /**
   * The page is a recognised ID card or passport page. Only there two finder squares are enough to place a code, the
   * finders are not checked along the diagonals, and a code may take up to 60% of the page. Anywhere else (a table of
   * numbers, a form) three finders that pass every check are needed, and no code is bigger than a quarter of the page.
   */
  idPage?: boolean;
  /** Longest side the work is done at; larger pages are reduced first. */
  workLongEdge?: number;
}

// ---- raster helpers ----

function resample(src: Grey, scale: number): Grey {
  if (Math.abs(scale - 1) < 1e-6) return src;
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (scale < 1) {
        // box average
        const x0 = Math.floor(x / scale);
        const x1 = Math.max(x0 + 1, Math.min(src.width, Math.floor((x + 1) / scale)));
        const y0 = Math.floor(y / scale);
        const y1 = Math.max(y0 + 1, Math.min(src.height, Math.floor((y + 1) / scale)));
        let sum = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += src.data[yy * src.width + xx];
        out[y * w + x] = sum / ((x1 - x0) * (y1 - y0));
      } else {
        // bilinear
        const fx = Math.min(src.width - 1, x / scale);
        const fy = Math.min(src.height - 1, y / scale);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(src.width - 1, x0 + 1);
        const y1 = Math.min(src.height - 1, y0 + 1);
        const ax = fx - x0;
        const ay = fy - y0;
        const v = src.data[y0 * src.width + x0] * (1 - ax) * (1 - ay) + src.data[y0 * src.width + x1] * ax * (1 - ay) + src.data[y1 * src.width + x0] * (1 - ax) * ay + src.data[y1 * src.width + x1] * ax * ay;
        out[y * w + x] = v;
      }
    }
  }
  return { data: out, width: w, height: h };
}

/** 1 where a pixel is darker than its neighbourhood (mean of a square window) by `bias` grey levels. */
export function binarise(g: Grey, windowSize: number, bias: number): Uint8Array {
  const { width, height, data } = g;
  const half = Math.max(4, windowSize >> 1);
  const W = width + 1;
  const integral = new Float64Array(W * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[y * width + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const mean = (integral[y1 * W + x1] - integral[y0 * W + x1] - integral[y1 * W + x0] + integral[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
      if (data[y * width + x] < mean - bias) out[y * width + x] = 1;
    }
  }
  return out;
}

// ---- QR finder patterns ----

interface Finder {
  x: number;
  y: number;
  /** Module size in pixels. */
  m: number;
}

/** Does a run-length quintuple (dark, light, dark, light, dark) look like 1:1:3:1:1? Returns the module size or 0. */
function ratio11311(r: number[]): number {
  const total = r[0] + r[1] + r[2] + r[3] + r[4];
  if (total < 7) return 0;
  const m = total / 7;
  const tol = m * 0.7;
  if (Math.abs(r[0] - m) > tol || Math.abs(r[1] - m) > tol || Math.abs(r[3] - m) > tol || Math.abs(r[4] - m) > tol) return 0;
  if (Math.abs(r[2] - 3 * m) > 3 * tol) return 0;
  return m;
}

/** Cuts the line through (x, y) in direction (dx, dy) into runs around the point and checks it is 1:1:3:1:1 centred there. */
function crossCheck(bin: Uint8Array, w: number, h: number, x: number, y: number, dx: number, dy: number): { m: number; centre: number } | null {
  const at = (i: number) => {
    const px = x + dx * i;
    const py = y + dy * i;
    return px < 0 || py < 0 || px >= w || py >= h ? -1 : bin[py * w + px];
  };
  if (at(0) !== 1) return null;
  /** Length of the run of `value` starting at offset `from` and going in `step` direction. */
  const run = (from: number, step: number, value: number) => {
    let n = 0;
    while (at(from + step * n) === value) n++;
    return n;
  };
  const up = run(-1, -1, 1);
  const down = run(1, 1, 1);
  const l1 = run(-up - 1, -1, 0);
  const d1 = run(-up - 1 - l1, -1, 1);
  const l2 = run(down + 1, 1, 0);
  const d2 = run(down + 1 + l2, 1, 1);
  const runs = [d1, l1, up + down + 1, l2, d2];
  if (runs.some((r) => r === 0)) return null;
  const m = ratio11311(runs);
  return m ? { m, centre: (down - up) / 2 } : null;
}

/**
 * `rings`: also cut the square along both diagonals, which must read 1:1:3:1:1 as well. Concentric rings do (a line
 * through the centre of nested squares meets every ring at the same factor); the crossing of a table's ruling and the
 * digits in its cells, or the "O" of a headline, read right along the axes by luck and not along the diagonals.
 */
export function findFinders(bin: Uint8Array, w: number, h: number, rings = false): Finder[] {
  const found: Finder[] = [];
  for (let y = 0; y < h; y++) {
    // run-length encode the row
    const starts: number[] = [];
    const vals: number[] = [];
    let x = 0;
    while (x < w) {
      const v = bin[y * w + x];
      starts.push(x);
      vals.push(v);
      while (x < w && bin[y * w + x] === v) x++;
    }
    starts.push(w);
    for (let i = 0; i + 4 < vals.length; i++) {
      if (vals[i] !== 1) continue;
      const r = [0, 1, 2, 3, 4].map((k) => starts[i + k + 1] - starts[i + k]);
      const m = ratio11311(r);
      if (!m) continue;
      const cx = Math.round(starts[i] + (r[0] + r[1]) + r[2] / 2);
      const v = crossCheck(bin, w, h, cx, y, 0, 1);
      if (!v) continue;
      const cy = Math.round(y + v.centre);
      const hz = crossCheck(bin, w, h, cx, cy, 1, 0);
      if (!hz) continue;
      const mm = (m + v.m + hz.m) / 3;
      if (Math.abs(v.m - hz.m) > mm * 0.6) continue;
      if (rings) {
        const d1 = crossCheck(bin, w, h, Math.round(cx + hz.centre), cy, 1, 1);
        const d2 = d1 && crossCheck(bin, w, h, Math.round(cx + hz.centre), cy, 1, -1);
        // a diagonal step is 1.41 pixels long: its module is 1.41 times the size in diagonal steps' worth of pixels
        if (!d1 || !d2 || Math.abs(d1.m * Math.SQRT2 - mm) > mm * 0.7 || Math.abs(d2.m * Math.SQRT2 - mm) > mm * 0.7) continue;
      }
      found.push({ x: cx + hz.centre, y: cy, m: mm });
    }
  }
  // many rows of one square give many hits: average the ones that coincide
  const out: (Finder & { n: number })[] = [];
  for (const f of found) {
    const hit = out.find((o) => Math.hypot(o.x - f.x, o.y - f.y) < Math.max(o.m, f.m) * 3.5 && Math.abs(o.m - f.m) < Math.max(o.m, f.m) * 0.6);
    if (hit) {
      hit.x = (hit.x * hit.n + f.x) / (hit.n + 1);
      hit.y = (hit.y * hit.n + f.y) / (hit.n + 1);
      hit.m = (hit.m * hit.n + f.m) / (hit.n + 1);
      hit.n++;
    } else out.push({ ...f, n: 1 });
  }
  return out.filter((f) => f.n >= Math.max(2, Math.round(1.5 * f.m)));
}

/** Share of horizontal and vertical neighbour pairs that differ inside a box: high for a code, low for white or solid. */
export function transitionDensity(bin: Uint8Array, w: number, h: number, b: BBox): number {
  const x0 = Math.max(0, Math.floor(b.x));
  const y0 = Math.max(0, Math.floor(b.y));
  const x1 = Math.min(w - 1, Math.ceil(b.x + b.w));
  const y1 = Math.min(h - 1, Math.ceil(b.y + b.h));
  let t = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      t += (bin[y * w + x] !== bin[y * w + x + 1] ? 1 : 0) + (bin[y * w + x] !== bin[(y + 1) * w + x] ? 1 : 0);
      n += 2;
    }
  }
  return n ? t / n : 0;
}

/** Is there a dark run in the box (not near a finder size) that is far longer than any run of a code's modules? Ruled lines are. */
export function hasRuling(bin: Uint8Array, w: number, h: number, b: BBox, m: number): boolean {
  const x0 = Math.max(0, Math.floor(b.x));
  const y0 = Math.max(0, Math.floor(b.y));
  const x1 = Math.min(w, Math.ceil(b.x + b.w));
  const y1 = Math.min(h, Math.ceil(b.y + b.h));
  const limit = Math.max(12 * m, 14); // 7 modules is the widest dark run of a QR's own patterns; data runs are shorter
  let long = 0;
  const lines = Math.max(1, (y1 - y0) * 0.04);
  for (let y = y0; y < y1; y++) {
    let run = 0;
    for (let x = x0; x < x1; x++) {
      run = bin[y * w + x] ? run + 1 : 0;
      if (run > limit) {
        long++;
        break;
      }
    }
  }
  if (long > lines) return true;
  const cols = Math.max(1, (x1 - x0) * 0.04);
  long = 0;
  for (let x = x0; x < x1; x++) {
    let run = 0;
    for (let y = y0; y < y1; y++) {
      run = bin[y * w + x] ? run + 1 : 0;
      if (run > limit) {
        long++;
        break;
      }
    }
  }
  return long > cols;
}

export function qrBoxesFromFinders(f: Finder[], bin: Uint8Array, w: number, h: number, grey?: Grey, opts: { idPage?: boolean } = {}): BBox[] {
  const out: BBox[] = [];
  const scored: { box: BBox; score: number }[] = [];
  const cands = f.slice(0, 40);
  const used = new Set<number>();
  const half = (m: number) => 3.5 * m;
  // triples forming a right isosceles triangle
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      for (let k = j + 1; k < cands.length; k++) {
        const t = [cands[i], cands[j], cands[k]];
        const ms = t.map((c) => c.m);
        if (Math.max(...ms) > Math.min(...ms) * 1.7) continue;
        const pairs = [
          { a: 0, b: 1, c: 2 },
          { a: 0, b: 2, c: 1 },
          { a: 1, b: 2, c: 0 },
        ];
        for (const p of pairs) {
          // c is the right-angle corner
          const V = t[p.c];
          const P = t[p.a];
          const Q = t[p.b];
          const dp = Math.hypot(P.x - V.x, P.y - V.y);
          const dq = Math.hypot(Q.x - V.x, Q.y - V.y);
          const dh = Math.hypot(P.x - Q.x, P.y - Q.y);
          const m = (V.m + P.m + Q.m) / 3;
          if (dp < 8 * m || dq < 8 * m) continue;
          if (Math.abs(dp - dq) > Math.max(dp, dq) * 0.14) continue;
          if (Math.abs(dh - Math.hypot(dp, dq)) > dh * 0.1) continue;
          // the finders of one code are the same size, and the distance is a believable number of modules (21..177 modules wide)
          if (dp > 180 * m) continue;
          const R = { x: P.x + Q.x - V.x, y: P.y + Q.y - V.y };
          const xs = [V.x, P.x, Q.x, R.x];
          const ys = [V.y, P.y, Q.y, R.y];
          const pad = half(m);
          const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
          // a code is dense in transitions all over; a coincidence of finder-like marks is mostly white
          const dens = transitionDensity(bin, w, h, box);
          if (dens < 0.3 / m || (grey && (!toneIsBinary(grey, box) || hasQuietZone(grey, box) < 2))) continue;
          if (!opts.idPage && hasRuling(bin, w, h, box, m)) continue;
          scored.push({ box, score: dens * (1 - Math.abs(dp - dq) / Math.max(dp, dq)) });
          used.add(i).add(j).add(k);
        }
      }
    }
  }
  // two finders on one row or column: the code is the square on one side of them (the side with more modules).
  // Only on a recognised ID page: anywhere else two aligned squares are too easy to find (a table, a form's boxes).
  for (let i = 0; opts.idPage && i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      if (used.has(i) && used.has(j)) continue;
      const A = cands[i];
      const B = cands[j];
      const m = (A.m + B.m) / 2;
      if (Math.max(A.m, B.m) > Math.min(A.m, B.m) * 1.6) continue;
      const dx = Math.abs(A.x - B.x);
      const dy = Math.abs(A.y - B.y);
      const d = Math.max(dx, dy);
      if (d < 8 * m || Math.min(dx, dy) > d * 0.2) continue;
      const side = d + 7 * m;
      const horizontal = dx >= dy;
      const x0 = Math.min(A.x, B.x) - half(m);
      const y0 = Math.min(A.y, B.y) - half(m);
      const opts: BBox[] = horizontal ? [{ x: x0, y: y0, w: side, h: side }, { x: x0, y: y0 + 7 * m - side, w: side, h: side }] : [{ x: x0, y: y0, w: side, h: side }, { x: x0 + 7 * m - side, y: y0, w: side, h: side }];
      let best: BBox | null = null;
      let bestD = 0.3 / m;
      for (const o of opts) {
        const dens = transitionDensity(bin, w, h, o);
        if (dens > bestD && (!grey || (toneIsBinary(grey, o) && hasQuietZone(grey, o) >= 2))) {
          best = o;
          bestD = dens;
        }
      }
      if (best) scored.push({ box: best, score: bestD * 0.8 });
    }
  }
  // the best-supported boxes first; one that overlaps a better one is the same code seen through a wrong finder
  scored.sort((a, b) => b.score - a.score);
  for (const c of scored) if (!out.some((o) => containment(o, c.box) > 0.3)) out.push(c.box);
  return out;
}

// ---- fallback: dense two-tone square patch ----

export function toneIsBinary(g: Grey, b: BBox): boolean {
  const hist = new Array(32).fill(0);
  let n = 0;
  const x0 = Math.max(0, Math.floor(b.x));
  const y0 = Math.max(0, Math.floor(b.y));
  const x1 = Math.min(g.width, Math.ceil(b.x + b.w));
  const y1 = Math.min(g.height, Math.ceil(b.y + b.h));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      hist[g.data[y * g.width + x] >> 3]++;
      n++;
    }
  }
  if (!n) return false;
  const pct = (p: number) => {
    let c = 0;
    for (let i = 0; i < 32; i++) {
      c += hist[i];
      if (c >= p * n) return i * 8 + 4;
    }
    return 255;
  };
  const lo = pct(0.15);
  const hi = pct(0.85);
  if (hi - lo < 70) return false;
  const mid = (lo + hi) / 2;
  const band = (hi - lo) * 0.22;
  let middle = 0;
  for (let i = 0; i < 32; i++) if (Math.abs(i * 8 + 4 - mid) < band) middle += hist[i];
  return middle / n <= 0.45;
}

interface Blocks {
  bw: number;
  bh: number;
  size: number;
  dense: Uint8Array;
}

export function denseBlocks(bin: Uint8Array, w: number, h: number, size: number, minDensity: number): Blocks {
  const bw = Math.floor(w / size);
  const bh = Math.floor(h / size);
  const dense = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let t = 0;
      let n = 0;
      for (let y = by * size; y < (by + 1) * size - 1; y++) {
        for (let x = bx * size; x < (bx + 1) * size - 1; x++) {
          t += (bin[y * w + x] !== bin[y * w + x + 1] ? 1 : 0) + (bin[y * w + x] !== bin[(y + 1) * w + x] ? 1 : 0);
          n += 2;
        }
      }
      dense[by * bw + bx] = t / n >= minDensity ? 1 : 0;
    }
  }
  return { bw, bh, size, dense };
}

/** 4-connected groups of set blocks as boxes in pixels. */
export function blockGroups(b: Blocks, closeGap = 1): BBox[] {
  const { bw, bh, size } = b;
  // close single-block holes so a code with a few sparse blocks stays one piece
  let d = b.dense;
  for (let pass = 0; pass < closeGap; pass++) {
    const next = Uint8Array.from(d);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        if (d[y * bw + x]) continue;
        const l = x > 0 && d[y * bw + x - 1];
        const r = x < bw - 1 && d[y * bw + x + 1];
        const u = y > 0 && d[(y - 1) * bw + x];
        const dn = y < bh - 1 && d[(y + 1) * bw + x];
        if ((l && r) || (u && dn)) next[y * bw + x] = 1;
      }
    }
    d = next;
  }
  const seen = new Uint8Array(bw * bh);
  const out: BBox[] = [];
  for (let s = 0; s < bw * bh; s++) {
    if (!d[s] || seen[s]) continue;
    const stack = [s];
    seen[s] = 1;
    let x0 = bw;
    let y0 = bh;
    let x1 = 0;
    let y1 = 0;
    let count = 0;
    while (stack.length) {
      const p = stack.pop() as number;
      const px = p % bw;
      const py = (p / bw) | 0;
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
      count++;
      for (const [nx, ny] of [[px - 1, py], [px + 1, py], [px, py - 1], [px, py + 1]]) {
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const q = ny * bw + nx;
        if (d[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (count >= 4) out.push({ x: x0 * size, y: y0 * size, w: (x1 - x0 + 1) * size, h: (y1 - y0 + 1) * size });
  }
  return out;
}

/** Fraction of block rows (or columns) of a box that are mostly dense: text has gaps between lines, a code has none. */
export function evenness(b: Blocks, box: BBox, rows: boolean): number {
  const x0 = Math.floor(box.x / b.size);
  const y0 = Math.floor(box.y / b.size);
  const x1 = Math.min(b.bw, x0 + Math.round(box.w / b.size));
  const y1 = Math.min(b.bh, y0 + Math.round(box.h / b.size));
  let good = 0;
  let total = 0;
  if (rows) {
    for (let y = y0; y < y1; y++) {
      let c = 0;
      for (let x = x0; x < x1; x++) c += b.dense[y * b.bw + x];
      total++;
      if (c >= (x1 - x0) * 0.6) good++;
    }
  } else {
    for (let x = x0; x < x1; x++) {
      let c = 0;
      for (let y = y0; y < y1; y++) c += b.dense[y * b.bw + x];
      total++;
      if (c >= (y1 - y0) * 0.6) good++;
    }
  }
  return total ? good / total : 0;
}

/** Blocks whose grey level changes a lot in BOTH directions (a code's modules; text changes mostly along its lines). */
export function textureBlocks(g: Grey, size: number, minGradient: number): Blocks {
  const { width, height, data } = g;
  const bw = Math.floor(width / size);
  const bh = Math.floor(height / size);
  const dense = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let gx = 0;
      let gy = 0;
      let n = 0;
      for (let y = by * size; y < (by + 1) * size - 1; y++) {
        for (let x = bx * size; x < (bx + 1) * size - 1; x++) {
          const v = data[y * width + x];
          gx += Math.abs(data[y * width + x + 1] - v);
          gy += Math.abs(data[(y + 1) * width + x] - v);
          n++;
        }
      }
      gx /= n;
      gy /= n;
      dense[by * bw + bx] = gx >= minGradient && gy >= minGradient && gx < gy * 2.2 && gy < gx * 2.2 ? 1 : 0;
    }
  }
  return { bw, bh, size, dense };
}

/** Mean and spread of grey levels in a box. */
function stats(g: Grey, b: BBox): { mean: number; sd: number; n: number } {
  const x0 = Math.max(0, Math.floor(b.x));
  const y0 = Math.max(0, Math.floor(b.y));
  const x1 = Math.min(g.width, Math.ceil(b.x + b.w));
  const y1 = Math.min(g.height, Math.ceil(b.y + b.h));
  let s = 0;
  let s2 = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = g.data[y * g.width + x];
      s += v;
      s2 += v * v;
      n++;
    }
  }
  const mean = n ? s / n : 0;
  return { mean, sd: n ? Math.sqrt(Math.max(0, s2 / n - mean * mean)) : 0, n };
}

/** A code sits on a plain light margin (its quiet zone): the ring just outside the box is lighter than the box and flat. */
export function hasQuietZone(g: Grey, box: BBox): number {
  const pad = Math.max(3, Math.min(box.w, box.h) * 0.08);
  const inner = stats(g, box);
  const sides: BBox[] = [
    { x: box.x - pad, y: box.y, w: pad, h: box.h },
    { x: box.x + box.w, y: box.y, w: pad, h: box.h },
    { x: box.x, y: box.y - pad, w: box.w, h: pad },
    { x: box.x, y: box.y + box.h, w: box.w, h: pad },
  ];
  let ok = 0;
  for (const s of sides) {
    if (s.x < 0 || s.y < 0 || s.x + s.w > g.width || s.y + s.h > g.height) continue;
    const st = stats(g, s);
    if (st.n && st.mean > inner.mean + 18 && st.sd < inner.sd * 0.6) ok++;
  }
  return ok;
}

/**
 * How evenly a box is covered by code-like texture: the box is cut into n x n cells and the share of cells that hold both
 * dark and light (between 20 and 80 percent dark, against the box's own mid grey) is returned. A QR code's modules fill
 * the square to its corners (1.0 for a sharp code, 0.6 and up for a blurred or tiny one); an emblem, a signature or a
 * photo leaves whole cells blank or solid (0.25 to 0.56 on the ID cards this was tuned on).
 */
export function evenTexture(g: Grey, b: BBox, n = 4): number {
  const x0 = Math.max(0, Math.floor(b.x));
  const y0 = Math.max(0, Math.floor(b.y));
  const x1 = Math.min(g.width, Math.ceil(b.x + b.w));
  const y1 = Math.min(g.height, Math.ceil(b.y + b.h));
  if (x1 - x0 < n || y1 - y0 < n) return 0;
  const hist = new Uint32Array(256);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[g.data[y * g.width + x]]++;
  const total = (x1 - x0) * (y1 - y0);
  const pct = (p: number) => {
    let c = 0;
    for (let i = 0; i < 256; i++) if ((c += hist[i]) >= p * total) return i;
    return 255;
  };
  const mid = (pct(0.15) + pct(0.85)) / 2;
  const cw = (x1 - x0) / n;
  const ch = (y1 - y0) / n;
  let good = 0;
  for (let cy = 0; cy < n; cy++) {
    for (let cx = 0; cx < n; cx++) {
      let dark = 0;
      let all = 0;
      for (let y = Math.floor(y0 + cy * ch); y < Math.floor(y0 + (cy + 1) * ch); y++) {
        for (let x = Math.floor(x0 + cx * cw); x < Math.floor(x0 + (cx + 1) * cw); x++) {
          all++;
          if (g.data[y * g.width + x] < mid) dark++;
        }
      }
      const f = all ? dark / all : 0;
      if (f >= 0.2 && f <= 0.8) good++;
    }
  }
  return good / (n * n);
}

/** Squares of the texture map that are nearly all texture, largest first: a code is one, a text block (with line gaps) is not. */
export function squarePatches(g: Grey): BBox[] {
  const long = Math.max(g.width, g.height);
  const size = Math.max(3, Math.round(long / 110));
  const blocks = textureBlocks(g, size, 7);
  const { bw, bh } = blocks;
  const W = bw + 1;
  const sat = new Int32Array(W * (bh + 1));
  for (let y = 0; y < bh; y++) {
    let row = 0;
    for (let x = 0; x < bw; x++) {
      row += blocks.dense[y * bw + x];
      sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + row;
    }
  }
  const sum = (x0: number, y0: number, s: number) => sat[(y0 + s) * W + x0 + s] - sat[y0 * W + x0 + s] - sat[(y0 + s) * W + x0] + sat[y0 * W + x0];
  const minS = Math.max(4, Math.ceil(Math.max(24, Math.min(g.width, g.height) * 0.14) / size));
  const maxS = Math.min(bw, bh, Math.floor((g.width * 0.7) / size));
  const taken = new Uint8Array(bw * bh);
  const out: BBox[] = [];
  let checks = 0;
  for (let s = maxS; s >= minS; s--) {
    const step = Math.max(1, s >> 3);
    for (let y0 = 0; y0 + s <= bh; y0 += step) {
      for (let x0 = 0; x0 + s <= bw; x0 += step) {
        if (sum(x0, y0, s) < s * s * 0.6) continue;
        if (taken[y0 * bw + x0] || taken[(y0 + s - 1) * bw + x0 + s - 1] || taken[y0 * bw + x0 + s - 1] || taken[(y0 + s - 1) * bw + x0]) continue;
        const box = { x: x0 * size, y: y0 * size, w: s * size, h: s * size };
        if (++checks > 1500) return out;
        if (stats(g, box).sd < 28 || hasQuietZone(g, box) < 3) continue;
        out.push(box);
        for (let yy = y0; yy < y0 + s; yy++) taken.fill(1, yy * bw + x0, yy * bw + x0 + s);
      }
    }
  }
  return out;
}

// ---- 1D barcodes and PDF417 ----

export function barPatches(g: Grey): BBox[] {
  const { width, height, data } = g;
  const long = Math.max(width, height);
  const size = Math.max(4, Math.round(long / 130));
  const bw = Math.floor(width / size);
  const bh = Math.floor(height / size);
  const ok = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let gx = 0;
      let gy = 0;
      let n = 0;
      for (let y = by * size; y < (by + 1) * size - 1; y++) {
        for (let x = bx * size; x < (bx + 1) * size - 1; x++) {
          const v = data[y * width + x];
          gx += Math.abs(data[y * width + x + 1] - v);
          gy += Math.abs(data[(y + 1) * width + x] - v);
          n++;
        }
      }
      gx /= n;
      gy /= n;
      ok[by * bw + bx] = gx > 14 && gy < gx * 0.4 ? 1 : 0;
    }
  }
  const blocks: Blocks = { bw, bh, size, dense: ok };
  const out: BBox[] = [];
  for (const box of blockGroups(blocks, 2)) {
    if (box.w < Math.max(40, long * 0.12) || box.h < Math.max(10, size * 2.5) || box.w < box.h * 1.2) continue;
    // the same bar pattern all the way down: rows from the top, middle and bottom of the patch correlate strongly
    const x0 = Math.floor(box.x);
    const x1 = Math.min(width, Math.ceil(box.x + box.w));
    const rows = [0.25, 0.5, 0.75].map((f) => Math.floor(box.y + box.h * f));
    const corr = (ra: number, rb: number) => {
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      const n = x1 - x0;
      for (let x = x0; x < x1; x++) {
        const a = data[ra * width + x];
        const b = data[rb * width + x];
        sa += a;
        sb += b;
        saa += a * a;
        sbb += b * b;
        sab += a * b;
      }
      const cov = sab / n - (sa / n) * (sb / n);
      const va = saa / n - (sa / n) ** 2;
      const vb = sbb / n - (sb / n) ** 2;
      return va > 1 && vb > 1 ? cov / Math.sqrt(va * vb) : 0;
    };
    const r = Math.min(corr(rows[0], rows[1]), corr(rows[1], rows[2]), corr(rows[0], rows[2]));
    if (r < 0.75) continue;
    out.push(box);
  }
  return out;
}

// ---- entry ----

function merge(boxes: BBox[]): BBox[] {
  const out: BBox[] = [];
  for (const b of boxes.sort((p, q) => area(q) - area(p))) {
    const i = out.findIndex((o) => containment(o, b) > 0.6);
    if (i < 0) out.push({ ...b });
    else {
      const o = out[i];
      // keep the larger when one holds the other; otherwise union
      if (area(b) > area(o) * 0.5) {
        const x0 = Math.min(o.x, b.x);
        const y0 = Math.min(o.y, b.y);
        out[i] = { x: x0, y: y0, w: Math.max(o.x + o.w, b.x + b.w) - x0, h: Math.max(o.y + o.h, b.y + b.h) - y0 };
      }
    }
  }
  return out;
}

/**
 * Where QR codes and barcodes are in a grey raster. Boxes are in the raster's pixels. QR boxes come from finder
 * patterns (at several scales and thresholds) and, with `fallback`, from dense two-tone square patches.
 */
export function locateCodes(grey: Grey, opts: LocateOptions = {}): CodeBoxes {
  const long = Math.max(grey.width, grey.height);
  const work = opts.workLongEdge ?? 1600;
  const k0 = Math.min(1, work / long);
  const base = resample(grey, k0);
  const qr: BBox[] = [];
  const scales = long * k0 < 640 ? [2, 1] : [1, 0.5, 0.25];
  for (const s of scales) {
    const g = resample(base, s);
    if (Math.min(g.width, g.height) < 40) continue;
    const win = Math.max(15, Math.round(Math.min(g.width, g.height) / 6));
    for (const bias of [8, 20]) {
      const bin = binarise(g, win, bias);
      const found = qrBoxesFromFinders(findFinders(bin, g.width, g.height, !opts.idPage), bin, g.width, g.height, g, { idPage: opts.idPage });
      qr.push(...found.map((b) => ({ x: b.x / (s * k0), y: b.y / (s * k0), w: b.w / (s * k0), h: b.h / (s * k0) })));
      if (found.length) break;
    }
  }
  const bars = barPatches(base).map((b) => ({ x: b.x / k0, y: b.y / k0, w: b.w / k0, h: b.h / k0 }));
  let qrBoxes = merge(qr);
  if (opts.fallback) {
    const patches = squarePatches(base).map((b) => ({ x: b.x / k0, y: b.y / k0, w: b.w / k0, h: b.h / k0 }));
    // a patch that is not already (mostly) a finder-based box
    qrBoxes = merge([...qrBoxes, ...patches.filter((p) => !qrBoxes.some((q) => containment(p, q) > 0.5))]);
  }
  const clip = (b: BBox): BBox => {
    const x0 = Math.max(0, b.x);
    const y0 = Math.max(0, b.y);
    return { x: x0, y: y0, w: Math.min(grey.width, b.x + b.w) - x0, h: Math.min(grey.height, b.y + b.h) - y0 };
  };
  const sane = (b: BBox) => b.w > 8 && b.h > 8 && area(b) < grey.width * grey.height * (opts.idPage ? 0.6 : 0.25);
  // The lenient searches (an ID page, the texture fallback) also find an emblem, a photo, a signature or a seal: a code is
  // two-tone and its modules fill the whole square.
  if (opts.idPage || opts.fallback) qrBoxes = qrBoxes.filter((b) => toneIsBinary(grey, b) && evenTexture(grey, b) >= 0.6);
  const barsOut = merge(bars.map(clip).filter(sane)).filter((b) => !qrBoxes.some((q) => intersection(q, b) > area(b) * 0.5));
  return { qr: qrBoxes.map(clip).filter(sane), bars: barsOut };
}
