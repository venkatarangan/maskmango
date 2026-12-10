import { describe, expect, it } from 'vitest';
import { adaptiveInk } from '../../../src/core/detect/vision/ink';
import { aadhaarBackAddressBlocks, aadhaarFrontNameLines, colourBannerBottom, panDateLine, type LayoutInput } from '../../../src/core/detect/vision/layout';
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

describe('Aadhaar front when OCR could not read the header (fix 8)', () => {
  function noHeader() {
    const f = front();
    // the header words are gone; its lettering is ink OCR could not read, plus a wide rule across the card
    return { luma: f.luma, words: f.words.filter((w) => w.line !== 0) };
  }
  it('does not take the unread header for a name line: the search starts below the colour banner', () => {
    const { luma, words } = noHeader();
    textRow(luma, 300, 40, 340, 28); // unread header lettering
    const found = aadhaarFrontNameLines(input(luma, words, { bannerBottom: 80 }));
    expect(found.every((f) => f.bbox!.y >= 80)).toBe(true);
    expect(found.some((f) => f.bbox!.y > 110 && f.bbox!.y < 160)).toBe(true);
  });
  it('starts a couple of lines above the English name when there is no banner either', () => {
    const { luma, words } = noHeader();
    textRow(luma, 300, 40, 340, 28);
    const found = aadhaarFrontNameLines(input(luma, words, { existing: [{ category: 'name', boxes: [{ x: 300, y: 190, w: 300, h: 30 }] }] }));
    expect(found.every((f) => f.bbox!.y > 100)).toBe(true);
  });
  it('rejects a line of ink across most of the card (a rule or header)', () => {
    const { luma, words } = noHeader();
    textRow(luma, 20, 100, 800, 24);
    const found = aadhaarFrontNameLines(input(luma, words, { bannerBottom: 20 }));
    expect(found.every((f) => f.bbox!.w <= W * 0.6)).toBe(true);
  });
});

describe('colourBannerBottom', () => {
  function card(banner: [number, number] | null) {
    const w = 200;
    const h = 120;
    const px = new Uint8ClampedArray(w * h * 4).fill(245);
    if (banner) for (let y = banner[0]; y < banner[1]; y++) for (let x = 40; x < 170; x++) px.set([240, 140, 20, 255], (y * w + x) * 4);
    return { px, w, h };
  }
  it('finds the bottom edge of a coloured banner in the top part', () => {
    const c = card([8, 20]);
    expect(colourBannerBottom(c.px, c.w, c.h)).toBe(20);
  });
  it('joins stacked strokes with a small gap', () => {
    const c = card([6, 14]);
    for (let y = 17; y < 26; y++) for (let x = 40; x < 170; x++) c.px.set([30, 160, 30, 255], (y * c.w + x) * 4);
    expect(colourBannerBottom(c.px, c.w, c.h)).toBe(26);
  });
  it('finds nothing on a plain card or when colour is only low on the page', () => {
    expect(colourBannerBottom(card(null).px, 200, 120)).toBeNull();
    const c = card([90, 110]);
    expect(colourBannerBottom(c.px, c.w, c.h)).toBeNull();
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
  it('does not search into a QR code beside the address (found without decoding it)', () => {
    const { luma, words } = back();
    textRow(luma, 920, 150, 60, 110); // QR-like ink at the right end
    const found = aadhaarBackAddressBlocks(input(luma, words, { existing: [...english, { category: 'qr', boxes: [{ x: 900, y: 140, w: 90, h: 130 }] }] }));
    for (const f of found) expect(f.bbox!.x + f.bbox!.w).toBeLessThanOrEqual(900);
  });
  it('anchors on the main English block, not on scraps of script that English-only OCR read as words', () => {
    const { luma, words } = back();
    const scraps = { category: 'address', boxes: [{ x: 276, y: 150, w: 88, h: 22 }, { x: 80, y: 230, w: 200, h: 22 }] };
    const found = aadhaarBackAddressBlocks(input(luma, words, { existing: [scraps, ...english] }));
    expect(found).toHaveLength(1);
    expect(found[0].bbox!.x).toBeLessThanOrEqual(45);
    expect(found[0].bbox!.x + found[0].bbox!.w).toBeLessThanOrEqual(560);
  });
  it('finds nothing when there is no script beside it', () => {
    const { words } = back();
    expect(aadhaarBackAddressBlocks(input(new Uint8Array(W * H).fill(240), words, { existing: english }))).toEqual([]);
  });
});

describe('PAN: the date of birth found by position when OCR never read it', () => {
  function pan() {
    const luma = new Uint8Array(W * H).fill(240);
    textRow(luma, 100, 150, 400, 26); // father's name (read)
    textRow(luma, 100, 215, 200, 14); // the "Date of Birth" label (small)
    textRow(luma, 100, 250, 170, 26); // the date, not read
    textRow(luma, 600, 250, 200, 20); // a signature to the right: not part of the search
    const words = [word(1, 'FATHER', 100, 150, 200, 26, 0), word(2, 'NAME', 310, 150, 190, 26, 0)];
    const existing = [{ category: 'name', boxes: [{ x: 100, y: 90, w: 400, h: 26 }] }, { category: 'name', boxes: [{ x: 100, y: 150, w: 400, h: 26 }] }];
    return { luma, words, existing };
  }
  it('takes the second ink line below the father line (the first is the label)', () => {
    const { luma, words, existing } = pan();
    const f = panDateLine(input(luma, words, { existing }));
    expect(f).toHaveLength(1);
    expect(f[0].category).toBe('dob');
    expect(f[0].bbox!.y).toBeGreaterThan(240);
    expect(f[0].bbox!.x + f[0].bbox!.w).toBeLessThan(560);
  });
  it('does nothing when a date was already found, or the names were not', () => {
    const { luma, words, existing } = pan();
    expect(panDateLine(input(luma, words, { existing: [...existing, { category: 'dob', boxes: [{ x: 1, y: 1, w: 10, h: 10 }] }] }))).toEqual([]);
    expect(panDateLine(input(luma, words, { existing: existing.slice(0, 1) }))).toEqual([]);
    expect(panDateLine(input(luma, words, { existing, enabled: (c) => c !== 'dob' }))).toEqual([]);
  });
});
