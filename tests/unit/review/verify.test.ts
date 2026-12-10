import { describe, expect, it } from 'vitest';
import { analysePage, maxOverlap, overlapShare, readableRemains } from '../../../src/core/verify/analyse';
import { residualFindings, type Residual } from '../../../src/core/verify';
import { otsuThreshold, binariseRgba } from '../../../src/core/ocr/binarise';
import { layout } from '../helpers';
import type { CategoryId } from '../../../src/config';

const cats: Partial<Record<CategoryId, boolean>> = { email: true, phone: true, ssn: true, aadhaar: true, name: true };

describe('overlap helpers', () => {
  it('overlapShare is the part of the first box inside the second', () => {
    expect(overlapShare({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 })).toBeCloseTo(0.5);
    expect(overlapShare({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 })).toBe(0);
    expect(overlapShare({ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 10, h: 10 })).toBe(0);
    expect(maxOverlap({ x: 0, y: 0, w: 10, h: 10 }, [{ x: 8, y: 0, w: 10, h: 10 }, { x: 4, y: 0, w: 10, h: 10 }])).toBeCloseTo(0.6);
  });
});

describe('analysePage (Double-check judgement)', () => {
  it('reports personal info that is readable in the output', () => {
    const words = layout(['Contact: test.person@example.com']);
    const r = analysePage({ words, masked: [], shown: [] }, { categories: cats, region: 'IN' });
    expect(r.residuals.map((x) => x.category)).toEqual(['email']);
    expect(r.residuals[0].boxes).toHaveLength(1);
  });
  it('finds nothing in a page with no personal info', () => {
    const words = layout(['Government of Testland', 'Specimen document only']);
    expect(analysePage({ words, masked: [], shown: [] }, { categories: cats }).residuals).toEqual([]);
  });
  it('does not report what the user chose to show, and counts it', () => {
    const words = layout(['Email: test.person@example.com']);
    const email = words[1].bbox;
    const r = analysePage({ words, masked: [], shown: [{ x: email.x - 3, y: email.y - 3, w: email.w + 6, h: email.h + 6 }] }, { categories: cats });
    expect(r.residuals).toEqual([]);
    expect(r.excluded).toBe(1);
  });
  it('still reports a finding that only brushes a region the user chose to show', () => {
    const words = layout(['Email: test.person@example.com']);
    const email = words[1].bbox;
    const r = analysePage({ words, masked: [], shown: [{ x: email.x + email.w - 10, y: email.y, w: 200, h: email.h }] }, { categories: cats });
    expect(r.residuals.map((x) => x.category)).toEqual(['email']);
  });
  it('leak heuristic: a confident OCR word lying on a mask is "text visible through a mask"', () => {
    const words = layout(['hello world']).map((w) => ({ ...w, conf: 90 }));
    const mask = { x: words[0].bbox.x - 2, y: words[0].bbox.y - 2, w: words[0].bbox.w + 4, h: words[0].bbox.h + 4 };
    const r = analysePage({ words, masked: [mask], shown: [] }, { categories: cats });
    expect(r.residuals).toHaveLength(1);
    expect(r.residuals[0]).toMatchObject({ category: 'visible', boxes: [words[0].bbox] });
  });
  it('the leak heuristic needs confidence above 60, more than 30% overlap and real characters', () => {
    const mk = (text: string, conf: number) => layout([text]).map((w) => ({ ...w, conf }));
    const onMask = (w: { bbox: { x: number; y: number; w: number; h: number } }) => ({ ...w.bbox });
    const low = mk('hello', 60);
    expect(analysePage({ words: low, masked: [onMask(low[0])], shown: [] }, { categories: cats }).residuals).toEqual([]);
    const junk = mk('|', 95);
    expect(analysePage({ words: junk, masked: [onMask(junk[0])], shown: [] }, { categories: cats }).residuals).toEqual([]);
    const edge = mk('hello', 95);
    const b = edge[0].bbox;
    const brushing = { x: b.x + b.w * 0.8, y: b.y, w: 100, h: b.h }; // 20% of the word
    expect(analysePage({ words: edge, masked: [brushing], shown: [] }, { categories: cats }).residuals).toEqual([]);
  });
  it('OCR noise that lands on a mask and looks like a number is not a leak of its own', () => {
    const words = layout(['2345 6789 0124']).map((w) => ({ ...w, conf: 30 }));
    const masked = [{ x: 0, y: 0, w: 1000, h: 100 }];
    expect(analysePage({ words, masked, shown: [] }, { categories: cats }).residuals).toEqual([]);
  });
});

describe('residualFindings ("Mask these too")', () => {
  const thumb = new Blob();
  const residual = (id: number, page: number, category: Residual['category'], boxes: { x: number; y: number; w: number; h: number }[]): Residual => ({ id, page, category, boxes, thumb });
  it('makes one box finding per line, source "verify", grouped by page', () => {
    const out = residualFindings([
      residual(1, 0, 'email', [{ x: 1, y: 2, w: 3, h: 4 }]),
      residual(2, 1, 'address', [{ x: 5, y: 6, w: 7, h: 8 }, { x: 5, y: 20, w: 7, h: 8 }]),
      residual(3, 0, 'visible', [{ x: 9, y: 9, w: 9, h: 9 }]),
    ]);
    expect(out.map((p) => [p.page, p.findings.length])).toEqual([[0, 2], [1, 2]]);
    expect(out[0].findings.map((f) => f.category)).toEqual(['email', 'custom']);
    expect(out.flatMap((p) => p.findings).every((f) => f.source === 'verify' && f.bbox && !f.wordIds)).toBe(true);
  });
});

describe('binarise (second OCR pass)', () => {
  it('Otsu puts the threshold between two clusters of grey levels', () => {
    const hist = new Uint32Array(256);
    hist[30] = 500;
    hist[220] = 500;
    const t = otsuThreshold(hist);
    expect(t).toBeGreaterThanOrEqual(30);
    expect(t).toBeLessThan(220);
    expect(otsuThreshold(new Uint32Array(256))).toBe(128);
  });
  it('turns pixels pure black or white and opaque', () => {
    const px = new Uint8ClampedArray([20, 20, 20, 255, 240, 240, 240, 255, 30, 35, 25, 128, 250, 245, 250, 255]);
    binariseRgba(px);
    expect([...px]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
  });
});

describe('readableRemains (information only)', () => {
  const sure = (specs: string[]) => layout(specs).map((w) => ({ ...w, conf: 92 }));
  it('counts confident words that are not printed labels or headings', () => {
    const words = sure(['Government of India', 'Name: Testington Personage', 'Signature']);
    expect(readableRemains(words, [])).toBe(2);
  });
  it('ignores unsure words and short ones', () => {
    const words = layout(['Testington Personage']).map((w, i) => ({ ...w, conf: i ? 40 : 92 }));
    expect(readableRemains(words, [])).toBe(1);
    expect(readableRemains(sure(['No Id']), [])).toBe(0);
  });
  it('ignores what the person chose to show', () => {
    const words = sure(['Testington']);
    expect(readableRemains(words, [words[0].bbox])).toBe(0);
  });
});
