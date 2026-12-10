import { describe, expect, it } from 'vitest';
import { dropDuplicateOcr, groupIntoLines, iou, multiply, textItemWords, wordsFromOcr, type RawWord } from '../../src/core/load/geometry';
import { effectiveDpi, hasLargeImage, ocrImageRegions, resolveDpi, scanImages, type OpsTable } from '../../src/core/load/dpi';
import { fieldValueWords } from '../../src/core/load/pdf';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const raw = (text: string, x: number, y: number, w = 40, h = 20, line?: number): RawWord => ({ text, bbox: box(x, y, w, h), line });

describe('textItemWords', () => {
  // 612x792 page at 1.5x, y axis flipped (pdf.js viewport transform).
  const viewport = [1.5, 0, 0, -1.5, 0, 1188];
  const item = { str: 'Hello World', transform: [12, 0, 0, 12, 100, 700], width: 66, height: 12 };

  it('splits an item into words that tile its width and sit on the baseline', () => {
    const [hello, world] = textItemWords(item, viewport);
    expect(hello.text).toBe('Hello');
    expect(world.text).toBe('World');
    expect(hello.bbox.x).toBeCloseTo(150, 5); // 100pt * 1.5
    expect(world.bbox.x).toBeGreaterThan(hello.bbox.x); // in reading order (edges between words overlap by the padding)
    expect(world.bbox.x + world.bbox.w).toBeCloseTo(150 + 66 * 1.5, 5);
    // baseline at device y = 1188 - 700*1.5 = 138; box covers ascent above and descent below
    expect(hello.bbox.y).toBeCloseTo(138 - 0.88 * 12 * 1.5, 5);
    expect(hello.bbox.h).toBeCloseTo(1.1 * 12 * 1.5, 5);
  });
  it('apportions width by glyph widths, so "iii" is narrower than "WWW"', () => {
    const [narrow, wide] = textItemWords({ str: 'iii WWW', transform: [10, 0, 0, 10, 0, 0], width: 40, height: 10 }, [1, 0, 0, 1, 0, 0]);
    expect(narrow.bbox.w).toBeLessThan(wide.bbox.w / 2);
  });
  it('handles rotated pages: text running down the page gives a tall, narrow box', () => {
    const rotated = [0, 1.5, 1.5, 0, 0, 0]; // 90 degree rotation + scale
    const [w] = textItemWords({ str: 'Vertical', transform: [12, 0, 0, 12, 50, 50], width: 50, height: 12 }, rotated);
    expect(w.bbox.h).toBeGreaterThan(w.bbox.w);
  });
  it('skips whitespace-only items and keeps punctuation inside words', () => {
    expect(textItemWords({ ...item, str: '   ' }, viewport)).toEqual([]);
    expect(textItemWords({ ...item, str: 'a@b.com,' }, viewport).map((w) => w.text)).toEqual(['a@b.com,']);
  });
  it('uses a font measure when given: "WW ii" splits by measured widths, not by the Helvetica-like weights', () => {
    const identity = [1, 0, 0, 1, 0, 0];
    const item2 = { str: 'WW ii', transform: [10, 0, 0, 10, 0, 100], width: 60, height: 10 };
    // a font where every glyph is the same width: each word gets 2/5 of the width plus the space's 1/5
    const mono = (t: string) => [...t].length * 10;
    const [ww, ii] = textItemWords(item2, identity, mono);
    expect(ww.bbox.x).toBeCloseTo(0, 5);
    expect(ww.bbox.w).toBeCloseTo(24 + 3, 5); // 2/5 * 60 plus 0.3 em (3) on the inner side
    expect(ii.bbox.x).toBeCloseTo(36 - 3, 5); // starts at 3/5 * 60, 3 earlier for the padding
    expect(ii.bbox.x + ii.bbox.w).toBeCloseTo(60, 5);
    // without a measure the weights make "WW" much wider than "ii"
    const [w2, i2] = textItemWords(item2, identity);
    expect(w2.bbox.w).toBeGreaterThan(i2.bbox.w * 1.5);
  });
  it('falls back to glyph weights when the measure gives nothing usable', () => {
    const [a, b] = textItemWords({ str: 'ab cd', transform: [10, 0, 0, 10, 0, 0], width: 50, height: 10 }, [1, 0, 0, 1, 0, 0], () => 0);
    expect(a.text).toBe('ab');
    expect(b.text).toBe('cd');
    expect(Number.isFinite(a.bbox.w)).toBe(true);
  });
  it('pads only the edges between words: the item start and end stay exact, a single word gets no padding', () => {
    const identity = [1, 0, 0, 1, 0, 0];
    const [one] = textItemWords({ str: 'hello', transform: [10, 0, 0, 10, 5, 0], width: 40, height: 10 }, identity);
    expect(one.bbox.x).toBeCloseTo(5, 5);
    expect(one.bbox.w).toBeCloseTo(40, 5);
    const words = textItemWords({ str: 'a b c', transform: [10, 0, 0, 10, 5, 0], width: 50, height: 10 }, identity, (t) => [...t].length);
    expect(words[0].bbox.x).toBeCloseTo(5, 5);
    const last = words[2].bbox;
    expect(last.x + last.w).toBeCloseTo(55, 5);
    expect(words[1].bbox.w).toBeGreaterThan(10 + 3); // padded on both sides
  });
  it('multiply applies the second matrix first', () => {
    expect(multiply([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 5, 5])).toEqual([2, 0, 0, 2, 10, 10]);
  });
});

describe('groupIntoLines', () => {
  it('groups by baseline, orders top-down and left-right, and numbers the words', () => {
    const words = groupIntoLines([raw('World', 100, 52), raw('Second', 10, 100), raw('Hello', 10, 50), raw('line', 80, 102)]);
    expect(words.map((w) => w.text)).toEqual(['Hello', 'World', 'Second', 'line']);
    expect(words.map((w) => w.line)).toEqual([0, 0, 1, 1]);
    expect(words.map((w) => w.id)).toEqual([0, 1, 2, 3]);
  });
  it('keeps clearly separate rows apart even when close', () => {
    const words = groupIntoLines([raw('a', 0, 0), raw('b', 0, 25), raw('c', 0, 50)]);
    expect(new Set(words.map((w) => w.line)).size).toBe(3);
  });
  it('drops empty and zero-size words', () => {
    expect(groupIntoLines([raw(' ', 0, 0), raw('x', 0, 0, 0, 0), raw('ok', 0, 0)]).map((w) => w.text)).toEqual(['ok']);
  });
});

describe('wordsFromOcr', () => {
  it('keeps the OCR engine\'s lines', () => {
    const words = wordsFromOcr([raw('b', 60, 10, 40, 20, 7), raw('a', 10, 10, 40, 20, 7), raw('c', 10, 60, 40, 20, 9)]);
    expect(words.map((w) => `${w.text}:${w.line}`)).toEqual(['a:0', 'b:0', 'c:1']);
  });
});

describe('dropDuplicateOcr', () => {
  const text = [raw('Name', 10, 10, 60, 20)];
  it('removes OCR words that repeat a text-layer word (IoU > 0.5)', () => {
    expect(iou(box(10, 10, 60, 20), box(12, 10, 60, 20))).toBeGreaterThan(0.5);
    expect(dropDuplicateOcr(text, [raw('Name', 12, 11, 58, 19), raw('Other', 200, 10)])).toEqual([raw('Other', 200, 10)]);
  });
  it('keeps overlapping-but-different words and words elsewhere', () => {
    expect(dropDuplicateOcr(text, [raw('x', 60, 10, 60, 20)])).toHaveLength(1);
  });
});

const OPS: OpsTable = {
  save: 10,
  restore: 11,
  transform: 12,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
  paintImageMaskXObject: 83,
};
const list = (...ops: [number, unknown][]) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1]) });

describe('scanImages and DPI', () => {
  const scan = list([OPS.save, null], [OPS.transform, [600, 0, 0, 800, 6, -4]], [OPS.paintImageXObject, ['img_p0_1', 2480, 3308]], [OPS.restore, null]);

  it('finds the placed size of the main picture and its effective DPI', () => {
    const images = scanImages(scan, OPS);
    expect(images.count).toBe(1);
    expect(images.largest).toMatchObject({ pixelsW: 2480, widthPt: 600, heightPt: 800 });
    expect(effectiveDpi(images)).toBeCloseTo(2480 / (600 / 72), 3); // 297.6
    expect(hasLargeImage(images, 612, 792)).toBe(true);
  });
  it('follows nested save/restore and form XObjects', () => {
    const nested = list(
      [OPS.save, null],
      [OPS.transform, [0.5, 0, 0, 0.5, 0, 0]],
      [OPS.paintFormXObjectBegin, [[400, 0, 0, 600, 0, 0], [0, 0, 1, 1]]],
      [OPS.save, null],
      [OPS.transform, [1, 0, 0, 1, 0, 0]],
      [OPS.paintImageXObject, ['x', 1000, 1500]],
      [OPS.restore, null],
      [OPS.paintFormXObjectEnd, null],
      [OPS.paintImageXObject, ['logo', 50, 50]], // still scaled by 0.5 only: 0.5pt wide
      [OPS.restore, null],
      [OPS.paintImageXObject, ['after', 10, 10]], // identity again: 1pt wide
    );
    const images = scanImages(nested, OPS);
    expect(images.count).toBe(3);
    expect(images.largest).toMatchObject({ pixelsW: 1000, widthPt: 200, heightPt: 300 });
  });
  it('reads inline images whose size is in the first argument', () => {
    const inline = list([OPS.transform, [100, 0, 0, 100, 0, 0]], [OPS.paintInlineImageXObject, [{ width: 300, height: 300 }]]);
    expect(scanImages(inline, OPS).largest).toMatchObject({ pixelsW: 300, widthPt: 100 });
  });
  it('small pictures (logos) do not make a page a scan', () => {
    const logo = list([OPS.save, null], [OPS.transform, [50, 0, 0, 30, 10, 10]], [OPS.paintImageXObject, ['logo', 200, 120]], [OPS.restore, null]);
    expect(hasLargeImage(scanImages(logo, OPS), 612, 792)).toBe(false);
  });
  it('a page with no pictures has no DPI', () => {
    expect(effectiveDpi(scanImages(list(), OPS))).toBeNull();
  });

  it('resolveDpi: original follows a scanned page, clamped to 100-300, else 150', () => {
    const images = scanImages(scan, OPS);
    expect(resolveDpi('original', images, true)).toBe(298);
    expect(resolveDpi('original', images, false)).toBe(150); // digital page
    expect(resolveDpi('original', scanImages(list(), OPS), true)).toBe(150); // unknown
    const hi = scanImages(list([OPS.transform, [72, 0, 0, 72, 0, 0]], [OPS.paintImageXObject, ['x', 600, 600]]), OPS); // 600 DPI
    expect(resolveDpi('original', hi, true)).toBe(300);
    const lo = scanImages(list([OPS.transform, [720, 0, 0, 720, 0, 0]], [OPS.paintImageXObject, ['x', 500, 500]]), OPS); // 50 DPI
    expect(resolveDpi('original', lo, true)).toBe(100);
  });
  it('resolveDpi: the presets override', () => {
    const images = scanImages(scan, OPS);
    expect([resolveDpi('small', images, true), resolveDpi('medium', images, true), resolveDpi('large', images, false)]).toEqual([100, 150, 300]);
  });
});

describe('scanImages: matrix order', () => {
  it('composes successive "cm" operators the PDF way (pdf-lib emits translate, then scale)', () => {
    const images = scanImages(list([OPS.save, null], [OPS.transform, [1, 0, 0, 1, 100, 300]], [OPS.transform, [400, 0, 0, 252, 0, 0]], [OPS.paintImageXObject, ['i', 10, 10]], [OPS.restore, null]), OPS);
    expect(images.placed[0].ctm).toEqual([400, 0, 0, 252, 100, 300]);
  });
});

describe('ocrImageRegions (pictures on a digital page worth reading)', () => {
  // 612 x 792 pt page rendered at 2x with the y axis flipped, like pdf.js
  const viewport = [2, 0, 0, -2, 0, 1584];
  const raster = { width: 1224, height: 1584 };
  const place = (w: number, h: number, x: number, y: number, px = 300) => scanImages(list([OPS.save, null], [OPS.transform, [w, 0, 0, h, x, y]], [OPS.paintImageXObject, ['i', px, px]], [OPS.restore, null]), OPS);

  it('picks a picture that is under 25% of the page but at least 3% of it, and gives its raster rect', () => {
    const images = place(200, 120, 50, 600); // 24000 pt2 of 484704: 5%
    expect(hasLargeImage(images, 612, 792)).toBe(false);
    const [r] = ocrImageRegions(images, viewport, raster);
    // 300 of its own pixels across 400 raster pixels: 0.75 per raster pixel
    expect(r).toEqual({ x: 100, y: 1584 - 2 * (600 + 120), w: 400, h: 240, native: 0.75 });
  });
  it('tells how much sharper a picture is than the raster it is drawn on', () => {
    const [r] = ocrImageRegions(place(100, 100, 10, 10, 600), viewport, raster); // 600 px over 200 raster px
    expect(r.native).toBe(3);
  });
  it('picks a picture that is 150 px on both edges even when it is under 3% of the page', () => {
    expect(ocrImageRegions(place(80, 80, 10, 10), viewport, raster)).toHaveLength(1); // 160 px square, 1.3%
  });
  it('ignores logos and thin rules', () => {
    expect(ocrImageRegions(place(40, 20, 10, 10), viewport, raster)).toEqual([]);
    expect(ocrImageRegions(place(500, 6, 10, 10), viewport, raster)).toEqual([]);
  });
  it('lists the largest first and clips to the page', () => {
    const images = scanImages(
      list([OPS.save, null], [OPS.transform, [90, 0, 0, 90, 0, 0]], [OPS.paintImageXObject, ['a', 100, 100]], [OPS.restore, null], [OPS.save, null], [OPS.transform, [300, 0, 0, 300, 400, 0]], [OPS.paintImageXObject, ['b', 100, 100]], [OPS.restore, null]),
      OPS,
    );
    const regions = ocrImageRegions(images, viewport, raster);
    expect(regions).toHaveLength(2);
    expect(regions[0].w * regions[0].h).toBeGreaterThan(regions[1].w * regions[1].h);
    expect(regions[0].x + regions[0].w).toBeLessThanOrEqual(raster.width);
  });
});

describe('fieldValueWords (typed-in PDF form fields)', () => {
  const viewport = [1.5, 0, 0, -1.5, 0, 1188];
  it('lays the words of a value inside the field rectangle', () => {
    const words = fieldValueWords('Test Person', [100, 700, 300, 720], viewport);
    expect(words.map((w) => w.text)).toEqual(['Test', 'Person']);
    expect(words[0].bbox.x).toBeCloseTo(150, 5);
    expect(words[1].bbox.x + words[1].bbox.w).toBeGreaterThan(words[0].bbox.x + words[0].bbox.w);
    expect(words[1].bbox.x + words[1].bbox.w).toBeLessThanOrEqual(450 + 1e-6);
    expect(words[0].bbox.y).toBeCloseTo(1188 - 720 * 1.5, 5);
    expect(words[0].bbox.h).toBeCloseTo(30, 5);
  });
  it('gives each line of a multi-line value its own row, and nothing for an empty value', () => {
    const words = fieldValueWords('12 Fake Street\nTown 560001', [100, 600, 300, 660], viewport);
    expect(new Set(words.map((w) => w.bbox.y)).size).toBe(2);
    expect(fieldValueWords('  ', [0, 0, 10, 10], viewport)).toEqual([]);
  });
});
