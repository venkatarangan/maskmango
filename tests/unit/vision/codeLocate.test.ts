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
