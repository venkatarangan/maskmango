import { describe, expect, it } from 'vitest';
import { boundTallBoxes, medianLineHeight } from '../../../src/core/detect/sanity';
import type { Finding, Word } from '../../../src/core/detect/types';

const w = (id: number, text: string, y: number, h = 20, line = id): Word => ({ id, text, bbox: { x: 20, y, w: text.length * 10, h }, line, conf: 90 });
const words = [w(0, 'Government', 10), w(1, 'Test', 60), w(2, 'Person', 90), w(3, 'DOB', 130), w(4, 'Male', 170), w(5, 'Number', 210)];

describe('boundTallBoxes', () => {
  it('measures the usual line height of the page', () => {
    expect(medianLineHeight(words)).toBe(20);
    expect(medianLineHeight(words.slice(0, 2))).toBe(0); // too few words to judge by
  });
  it('keeps a name of one or two lines and drops a box that runs over a header, a name and a label', () => {
    const two: Finding = { category: 'name', wordIds: [1, 2], source: 'template', confidence: 0.8 };
    const tall: Finding = { category: 'name', bbox: { x: 20, y: 10, w: 300, h: 100 }, source: 'vision', confidence: 0.5 };
    const kept = boundTallBoxes([two, tall], words);
    expect(kept).toEqual([two]);
  });
  it('judges each line box on its own: several lines are fine', () => {
    const lines: Finding = { category: 'name', wordIds: [0, 1, 2, 3, 4], source: 'template', confidence: 0.8 };
    expect(boundTallBoxes([lines], words)).toEqual([lines]);
  });
  it('never drops an address block, a face or a code, however tall', () => {
    const address: Finding = { category: 'address', wordIds: [0, 1, 2, 3, 4], source: 'label', confidence: 0.8 };
    const face: Finding = { category: 'face', bbox: { x: 0, y: 0, w: 100, h: 400 }, source: 'vision', confidence: 0.8 };
    const qr: Finding = { category: 'qr', bbox: { x: 0, y: 0, w: 300, h: 300 }, source: 'vision', confidence: 0.9 };
    expect(boundTallBoxes([address, face, qr], words)).toHaveLength(3);
  });
  it('leaves everything alone when the page has too few words to know its line height', () => {
    const f: Finding = { category: 'name', wordIds: [0, 1], source: 'template', confidence: 0.8 };
    expect(boundTallBoxes([f], words.slice(0, 2))).toEqual([f]);
  });
});
