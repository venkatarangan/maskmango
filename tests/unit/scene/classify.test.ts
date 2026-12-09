import { describe, expect, it } from 'vitest';
import { classify, pixelStats, textCoverage, wantsScene, type PixelStats } from '../../../src/core/detect/classify';
import type { Finding, Word } from '../../../src/core/detect/types';

const word = (text: string, w: number, h: number, conf = 90): Word => ({ id: 0, text, bbox: { x: 0, y: 0, w, h }, line: 0, conf });
const manyWords = (n: number, w: number, h: number) => Array.from({ length: n }, (_, i) => ({ ...word('hello', w, h), id: i }));

const document: PixelStats = { background: 0.8, colourEntropy: 0.1, edgeDensity: 0.05 };
const camera: PixelStats = { background: 0.1, colourEntropy: 0.75, edgeDensity: 0.2 };

describe('pixel statistics', () => {
  it('a plain page has a big ground and little colour; noise has neither', () => {
    const n = 64 * 64;
    const page = new Uint8ClampedArray(n * 4).fill(250);
    const noise = new Uint8ClampedArray(n * 4);
    let seed = 7;
    for (let i = 0; i < noise.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      noise[i] = i % 4 === 3 ? 255 : (seed >> 16) & 255;
    }
    const a = pixelStats(page, 64, 64);
    const b = pixelStats(noise, 64, 64);
    expect(a.background).toBeGreaterThan(0.95);
    expect(a.colourEntropy).toBeLessThan(0.05);
    expect(b.background).toBeLessThan(0.3);
    expect(b.colourEntropy).toBeGreaterThan(0.5);
    expect(b.edgeDensity).toBeGreaterThan(a.edgeDensity);
  });
});

describe('text coverage', () => {
  it('counts confident words of two characters or more', () => {
    const r = textCoverage([word('Hello', 100, 20), word('x', 50, 50), word('Low', 100, 20, 30)], 1000, 1000);
    expect(r.count).toBe(1);
    expect(r.coverage).toBeCloseTo(0.002);
  });
});

describe('photo or document', () => {
  const base = { findings: [] as Finding[], docTypes: [] as never[] };
  it('a text-heavy scan is a document', () => {
    const r = classify({ ...base, width: 2480, height: 3508, words: manyWords(400, 120, 40), stats: document });
    expect(r.kind).toBe('document');
  });
  it('a recognised ID template is a document even when the picture is big and colourful', () => {
    const r = classify({ width: 1600, height: 1000, words: manyWords(30, 100, 30), findings: [], docTypes: ['aadhaar-front'], stats: camera });
    expect(r.kind).toBe('document');
  });
  it('an ID photographed in a big picture with little text is mixed (scene search on)', () => {
    const r = classify({ width: 4000, height: 3000, words: manyWords(10, 100, 30), findings: [], docTypes: ['pan'], stats: camera });
    expect(r.kind).toBe('mixed');
    expect(wantsScene(r.kind)).toBe(true);
  });
  it('a camera photo with a little signage is a photo', () => {
    const r = classify({ ...base, width: 4000, height: 3000, words: manyWords(6, 80, 25), stats: camera });
    expect(r.kind).toBe('photo');
    expect(r.signals.megapixels).toBeCloseTo(12);
    expect(r.signals.photoScore).toBe(5);
  });
  it('a small screenshot is a document, however colourful', () => {
    expect(classify({ ...base, width: 1000, height: 700, words: manyWords(3, 60, 20), stats: { ...camera, background: 0.5 } }).kind).toBe('document');
  });
  it('a plain-ground big picture is never a plain photo', () => {
    expect(classify({ ...base, width: 3000, height: 2000, words: manyWords(5, 80, 25), stats: document }).kind).not.toBe('photo');
  });
  it('lots of text outweighs a photographic look', () => {
    expect(classify({ ...base, width: 4000, height: 3000, words: manyWords(300, 200, 60), stats: camera }).kind).toBe('document');
  });
  it('label evidence tips a borderline picture from document to mixed', () => {
    const stats = { background: 0.5, colourEntropy: 0.4, edgeDensity: 0.1 };
    const words = manyWords(20, 120, 75); // 3% of a 6 MP picture
    const f: Finding[] = [{ category: 'dob', wordIds: [0], source: 'label', confidence: 0.9 }];
    expect(classify({ width: 3000, height: 2000, words, findings: [], docTypes: [], stats }).kind).toBe('document');
    expect(classify({ width: 3000, height: 2000, words, findings: f, docTypes: [], stats }).kind).toBe('mixed');
  });
  it('only documents skip the scene search', () => {
    expect(wantsScene('document')).toBe(false);
    expect(wantsScene('photo')).toBe(true);
    expect(wantsScene('mixed')).toBe(true);
  });
});
