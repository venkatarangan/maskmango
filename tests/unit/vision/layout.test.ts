import { describe, expect, it } from 'vitest';
import { adaptiveInk } from '../../../src/core/detect/vision/ink';
import { aadhaarBackAddressBlocks, aadhaarFrontNameLines, type LayoutInput } from '../../../src/core/detect/vision/layout';
import type { Word } from '../../../src/core/detect/types';

const W = 1000;
const H = 600;

/** Dark text-like rows: a run of short strokes on one line. */
function textRow(luma: Uint8Array, x: number, y: number, width: number, h: number) {
  for (let sx = x; sx < x + width; sx += 12) for (let yy = y; yy < y + h; yy++) for (let xx = sx; xx < sx + 6; xx++) luma[yy * W + xx] = 20;
}
const word = (id: number, text: string, x: number, y: number, w: number, h: number, line: number, conf = 95): Word => ({ id, text, bbox: { x, y, w, h }, line, conf });

function front() {
  const luma = new Uint8Array(W * H).fill(240);
  textRow(luma, 300, 130, 240, 26); // the regional name line (script OCR cannot read)
  textRow(luma, 300, 190, 300, 30); // the English name line
  const words = [
    word(1, 'Government', 300, 40, 200, 28, 0),
    word(2, 'of', 510, 40, 30, 28, 0),
    word(3, 'India', 550, 40, 90, 28, 0),
    word(4, 'Test', 300, 190, 120, 30, 1),
    word(5, 'Person', 430, 190, 170, 30, 1),
    word(6, 'DOB:', 300, 260, 100, 28, 2),
    word(7, '01/01/1990', 410, 260, 200, 28, 2),
  ];
  return { luma, words };
}

const enabledAll = () => true;
function input(luma: Uint8Array, words: Word[], extra: Partial<LayoutInput> = {}): LayoutInput {
  // text OCR read with confidence is cleared from the ink, as the pipeline does
  const confident = words.filter((w) => (w.conf ?? 100) >= 80).map((w) => w.bbox);
  let ink = adaptiveInk(luma, W, H, 1, 41);
  const data = Uint8Array.from(ink.data);
  for (const b of confident) for (let y = Math.floor(b.y - 1); y < b.y + b.h + 1; y++) data.fill(0, y * W + Math.floor(b.x - 1), y * W + Math.ceil(b.x + b.w + 1));
  ink = { ...ink, data };
  return { words, page: { width: W, height: H }, ink, existing: [], enabled: enabledAll, ...extra };
}

describe('Aadhaar front: bilingual name lines found by position and ink', () => {
  it('masks the regional name line that OCR could not read', () => {
    const { luma, words } = front();
    const found = aadhaarFrontNameLines(input(luma, words));
    expect(found.length).toBeGreaterThanOrEqual(1);
    const regional = found.find((f) => f.bbox!.y < 160 && f.bbox!.y > 110);
    expect(regional, 'the line above the English name').toBeDefined();
    expect(regional!.category).toBe('name');
    expect(regional!.bbox!.x).toBeLessThanOrEqual(305);
    expect(regional!.bbox!.x + regional!.bbox!.w).toBeGreaterThanOrEqual(520);
  });
  it('does nothing without a date-of-birth line to anchor on', () => {
    const { luma, words } = front();
    expect(aadhaarFrontNameLines(input(luma, words.filter((w) => w.line !== 2)))).toEqual([]);
  });
  it('does nothing when names are switched off', () => {
    const { luma, words } = front();
    expect(aadhaarFrontNameLines(input(luma, words, { enabled: (c) => c !== 'name' }))).toEqual([]);
  });
  it('skips a line a name finding already covers', () => {
    const { luma, words } = front();
    const found = aadhaarFrontNameLines(input(luma, words, { existing: [{ category: 'name', boxes: [{ x: 290, y: 120, w: 270, h: 50 }] }] }));
    expect(found.every((f) => f.bbox!.y > 160 || f.bbox!.y < 110)).toBe(true);
  });
  it('keeps to the text column: a QR code on the same rows bounds the search', () => {
    const { luma, words } = front();
    textRow(luma, 700, 120, 240, 100); // QR-like ink to the right
    const found = aadhaarFrontNameLines(input(luma, words, { existing: [{ category: 'qr', boxes: [{ x: 690, y: 110, w: 260, h: 130 }] }] }));
    for (const f of found) expect(f.bbox!.x + f.bbox!.w).toBeLessThan(690);
  });
  it('starts to the right of a photo on the same rows', () => {
    const { luma, words } = front();
    textRow(luma, 40, 120, 220, 100);
    const found = aadhaarFrontNameLines(input(luma, words, { existing: [{ category: 'face', boxes: [{ x: 30, y: 100, w: 240, h: 200 }] }] }));
    for (const f of found) expect(f.bbox!.x).toBeGreaterThan(270);
  });
  it('takes at most three lines', () => {
    const { luma, words } = front();
    for (const y of [60, 90, 120, 160]) textRow(luma, 300, y, 200, 18);
    expect(aadhaarFrontNameLines(input(luma, words)).length).toBeLessThanOrEqual(3);
  });
});

describe('Aadhaar back: the regional address block beside the English one', () => {
  function back() {
    const luma = new Uint8Array(W * H).fill(240);
    for (const y of [150, 190, 230]) textRow(luma, 40, y, 360, 22); // regional block, left
    const words = [150, 190, 230].flatMap((y, i) => [word(10 + i * 2, 'Testville', 560, y, 150, 22, i), word(11 + i * 2, 'Karnataka', 720, y, 160, 22, i)]);
    return { luma, words };
  }
  const english = [{ category: 'address', boxes: [{ x: 560, y: 150, w: 320, h: 22 }, { x: 560, y: 190, w: 320, h: 22 }, { x: 560, y: 230, w: 320, h: 22 }] }];

  it('masks the ink block next to the English address', () => {
    const { luma, words } = back();
    const found = aadhaarBackAddressBlocks(input(luma, words, { existing: english }));
    expect(found).toHaveLength(1);
    expect(found[0].category).toBe('address');
    expect(found[0].bbox!.x).toBeLessThanOrEqual(45);
    expect(found[0].bbox!.y).toBeLessThanOrEqual(155);
    expect(found[0].bbox!.y + found[0].bbox!.h).toBeGreaterThanOrEqual(245);
  });
  it('needs the English address to anchor on, and the Address category on', () => {
    const { luma, words } = back();
    expect(aadhaarBackAddressBlocks(input(luma, words))).toEqual([]);
    expect(aadhaarBackAddressBlocks(input(luma, words, { existing: english, enabled: (c) => c !== 'address' }))).toEqual([]);
  });
  it('finds nothing when there is no script beside it', () => {
    const { words } = back();
    expect(aadhaarBackAddressBlocks(input(new Uint8Array(W * H).fill(240), words, { existing: english }))).toEqual([]);
  });
});
