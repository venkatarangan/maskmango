import { describe, expect, it } from 'vitest';
import { dropDuplicateOcr, groupIntoLines, iou, multiply, textItemWords, wordsFromOcr, type RawWord } from '../../src/core/load/geometry';
import { effectiveDpi, hasLargeImage, resolveDpi, scanImages, type OpsTable } from '../../src/core/load/dpi';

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
    expect(world.bbox.x).toBeGreaterThan(hello.bbox.x + hello.bbox.w); // a gap for the space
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
