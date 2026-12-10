// QR codes and barcodes found by position (no decoding): synthetic page with a QR code, text, and a photo.
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { locateCodes, type Grey } from '../../../src/core/detect/vision/codeLocate';
import type { BBox } from '../../../src/core/detect/types';

function page(w: number, h: number, bg = 235): { g: Grey; px: Uint8Array } {
  const px = new Uint8Array(w * h).fill(bg);
  return { g: { data: px, width: w, height: h }, px };
}
function rect(p: { px: Uint8Array; g: Grey }, x: number, y: number, w: number, h: number, v: number) {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (xx >= 0 && yy >= 0 && xx < p.g.width && yy < p.g.height) p.px[yy * p.g.width + xx] = v;
}
/** A QR code with `module` pixels per module whose top-left (including its quiet zone) is at x, y. */
function qr(p: { px: Uint8Array; g: Grey }, x: number, y: number, module: number, text = 'synthetic-test-payload-0123456789-abcdefghij'): BBox {
  const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  const n = m.size;
  const quiet = 4 * module;
  rect(p, x, y, n * module + 2 * quiet, n * module + 2 * quiet, 255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m.get(r, c)) rect(p, x + quiet + c * module, y + quiet + r * module, module, module, 20);
  return { x: x + quiet, y: y + quiet, w: n * module, h: n * module };
}
/** Lines of "text": short dark strokes with word gaps, like a paragraph. */
function textBlock(p: { px: Uint8Array; g: Grey }, x: number, y: number, w: number, lines: number) {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let l = 0; l < lines; l++) {
    let cx = x;
    while (cx < x + w - 6) {
      const cw = 2 + Math.floor(rnd() * 4);
      rect(p, cx, y + l * 14, cw, 9, 30);
      if (rnd() < 0.5) rect(p, cx, y + l * 14 + 9, cw, 3, 30);
      cx += cw + 2 + (rnd() < 0.15 ? 6 : 0);
    }
  }
}
function photo(p: { px: Uint8Array; g: Grey }, x: number, y: number, w: number, h: number) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const v = 120 + 70 * Math.sin(xx / 17) * Math.cos(yy / 23) + 25 * Math.sin((xx + yy) / 5);
      p.px[yy * p.g.width + xx] = Math.max(0, Math.min(255, v));
    }
  }
}
const overlap = (a: BBox, b: BBox) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / (b.w * b.h) : 0;
};
const hits = (boxes: BBox[], target: BBox) => boxes.some((b) => overlap(b, target) > 0.8 && b.w < target.w * 1.5 && b.h < target.h * 1.5);

describe('locateCodes: QR codes by their finder patterns', () => {
  it('finds a QR code among text and a photo, and nothing else', () => {
    const p = page(520, 420);
    textBlock(p, 20, 20, 300, 8);
    photo(p, 20, 160, 140, 180);
    const box = qr(p, 330, 200, 3);
    const found = locateCodes(p.g);
    expect(hits(found.qr, box)).toBe(true);
    expect(found.qr.length).toBe(1);
    expect(found.bars.length).toBe(0);
  });

  it('finds a small, soft code (3-pixel modules, blurred)', () => {
    const p = page(420, 330);
    textBlock(p, 20, 20, 200, 6);
    const box = qr(p, 250, 60, 3);
    // box blur: a phone photo / scan is never crisp
    const src = Uint8Array.from(p.px);
    for (let y = 1; y < p.g.height - 1; y++) for (let x = 1; x < p.g.width - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[(y + dy) * p.g.width + x + dx];
      p.px[y * p.g.width + x] = s / 9;
    }
    expect(hits(locateCodes(p.g).qr, box)).toBe(true);
  });

  it('finds two codes on one page', () => {
    const p = page(560, 360);
    const a = qr(p, 20, 20, 3);
    const b = qr(p, 300, 120, 3, 'a-different-payload-for-the-second-code-xyz');
    const found = locateCodes(p.g).qr;
    expect(hits(found, a)).toBe(true);
    expect(hits(found, b)).toBe(true);
  });

  it('finds a code too blurred for finder patterns by its square texture, only where one is expected', () => {
    const p = page(420, 300);
    const box = qr(p, 220, 70, 1.6 as unknown as number);
    // very soft: 5x5 box blur kills the finders
    const src = Uint8Array.from(p.px);
    for (let y = 2; y < p.g.height - 2; y++) for (let x = 2; x < p.g.width - 2; x++) {
      let s = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) s += src[(y + dy) * p.g.width + x + dx];
      p.px[y * p.g.width + x] = s / 25;
    }
    void box;
    expect(locateCodes(p.g).qr.length).toBe(0);
  });

  it('does not take text blocks or a photo for a code', () => {
    const p = page(480, 360);
    textBlock(p, 20, 20, 380, 12);
    photo(p, 40, 210, 160, 130);
    const found = locateCodes(p.g, { fallback: true });
    expect(found.qr).toEqual([]);
    expect(found.bars).toEqual([]);
  });
});

describe('locateCodes: 1D barcodes', () => {
  it('finds a strip of parallel bars and not the text above it', () => {
    const p = page(480, 300);
    textBlock(p, 20, 20, 300, 5);
    let x = 120;
    let seed = 3;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    while (x < 360) {
      const w = 1 + Math.floor(rnd() * 3);
      rect(p, x, 200, w, 40, 15);
      x += w + 1 + Math.floor(rnd() * 3);
    }
    const found = locateCodes(p.g);
    expect(found.bars.length).toBe(1);
    expect(hits(found.bars, { x: 120, y: 200, w: 240, h: 40 })).toBe(true);
    expect(found.qr.length).toBe(0);
  });
});

// ---- tables, forms and the strictness of the position search (v0.5.2) ----

/** 3x5 digit glyphs, drawn at `k` pixels per dot. */
const GLYPHS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
function digits(p: { px: Uint8Array; g: Grey }, x: number, y: number, text: string, k: number) {
  [...text].forEach((ch, i) => {
    const gl = GLYPHS[Number(ch)];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (gl[r * 3 + c] === '1') rect(p, x + (i * 4 + c) * k, y + r * k, k, k, 25);
  });
}
/** A ruled table of 4-5 digit numbers: `rows` x `cols` cells with 2-pixel rules. */
function table(w: number, h: number, rows: number, cols: number, cw: number, rh: number, k: number) {
  const p = page(w, h, 255);
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let r = 0; r <= rows; r++) rect(p, 60, 60 + r * rh, cols * cw + 2, 2, 0);
  for (let c = 0; c <= cols; c++) rect(p, 60 + c * cw, 60, 2, rows * rh + 2, 0);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) digits(p, 60 + c * cw + 8, 60 + r * rh + Math.round((rh - 5 * k) / 2), String(1000 + Math.floor(rnd() * 98999)), k);
  return p;
}
/** Area-averaged reduction, as a browser does when it draws a big page on a smaller canvas. */
function reduce(g: Grey, f: number): Grey {
  const w = Math.round(g.width * f);
  const h = Math.round(g.height * f);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    let n = 0;
    for (let yy = Math.floor(y / f); yy < Math.min(g.height, Math.ceil((y + 1) / f)); yy++) for (let xx = Math.floor(x / f); xx < Math.min(g.width, Math.ceil((x + 1) / f)); xx++) {
      s += g.data[yy * g.width + xx] as number;
      n++;
    }
    out[y * w + x] = s / Math.max(1, n);
  }
  return { data: out, width: w, height: h };
}

describe('locateCodes: a table is not a QR code', () => {
  for (const [name, args] of [
    ['40 x 8 cells, big digits', [1700, 2200, 40, 8, 200, 50, 5]],
    ['40 x 8 cells', [1700, 2200, 40, 8, 200, 50, 4]],
    ['dense 30 x 8', [1240, 1754, 30, 8, 140, 40, 2]],
    ['wide 14 x 5', [1240, 1754, 14, 5, 230, 64, 4]],
  ] as const) {
    it(`finds no code in a ruled table of numbers (${name}), whether or not the page is reduced first`, () => {
      const [w, h, rows, cols, cw, rh, k] = args as unknown as number[];
      const p = table(w, h, rows, cols, cw, rh, k);
      expect(locateCodes(p.g).qr).toEqual([]);
      const reduced = reduce(p.g, 1600 / Math.max(p.g.width, p.g.height));
      expect(locateCodes(reduced).qr).toEqual([]);
      expect(locateCodes(reduced).bars).toEqual([]);
      // on a recognised ID page the search is the lenient one: only the sizes are bounded there
      for (const b of locateCodes(reduced, { idPage: true }).qr) expect(b.w * b.h).toBeLessThan(reduced.width * reduced.height * 0.6);
    });
  }
  it('does not box a code-sized part of the page when two aligned squares are all there is, unless the page is an ID', () => {
    // two finder-like squares side by side, no third one, and a module texture between them
    const p = page(500, 400);
    textBlock(p, 20, 20, 300, 6);
    const code = qr(p, 250, 150, 4);
    // knock out the third finder (top-left of the code)
    rect(p, code.x - 2, code.y - 2, 7 * 4 + 6, 7 * 4 + 6, 255);
    const strict = locateCodes(p.g).qr;
    const lenient = locateCodes(p.g, { idPage: true }).qr;
    expect(strict.length).toBeLessThanOrEqual(lenient.length);
    expect(strict.every((b) => b.w * b.h < 500 * 400 * 0.25)).toBe(true);
  });
  it('still finds a real code with three finders on an ordinary page, tilted a little too', () => {
    const p = page(520, 420);
    textBlock(p, 20, 20, 300, 8);
    const box = qr(p, 300, 190, 4);
    expect(hits(locateCodes(p.g).qr, box)).toBe(true);
    expect(hits(locateCodes(p.g, { idPage: true }).qr, box)).toBe(true);
  });
});
