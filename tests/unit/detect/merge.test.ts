import { describe, expect, it } from 'vitest';
import { mergeFindings, findingBoxes } from '../../../src/core/detect';
import type { Finding } from '../../../src/core/detect/types';
import { layout } from '../helpers';

const f = (category: Finding['category'], wordIds: number[], confidence = 0.8, source: Finding['source'] = 'rule'): Finding => ({ category, wordIds, confidence, source });

describe('mergeFindings', () => {
  it('unions overlapping findings of one category and keeps the stronger confidence and source', () => {
    const out = mergeFindings([f('name', [1, 2], 0.6, 'label'), f('name', [2, 3], 0.8, 'template'), f('name', [7], 0.5, 'label')]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ category: 'name', wordIds: [1, 2, 3], confidence: 0.8, source: 'template' });
    expect(out[1].wordIds).toEqual([7]);
  });
  it('dedupes identical findings', () => {
    expect(mergeFindings([f('pan', [4]), f('pan', [4])])).toHaveLength(1);
  });
  it('keeps the more confident of two token categories on the same words', () => {
    const out = mergeFindings([f('phone', [1], 0.65), f('aadhaar', [1], 0.95)]);
    expect(out.map((x) => x.category)).toEqual(['aadhaar']);
  });
  it('breaks a confidence tie by category priority', () => {
    expect(mergeFindings([f('phone', [1], 0.8), f('card', [1], 0.8)]).map((x) => x.category)).toEqual(['card']);
  });
  it('keeps a name or address that merely contains a phone number', () => {
    const out = mergeFindings([f('address', [1, 2, 3, 4], 0.75, 'label'), f('phone', [3, 4], 0.9)]);
    expect(out.map((x) => x.category).sort()).toEqual(['address', 'phone']);
  });
  it('lets separate words of different categories coexist', () => {
    expect(mergeFindings([f('pan', [1]), f('email', [2])])).toHaveLength(2);
  });
  it('passes box findings through and sorts by position', () => {
    const out = mergeFindings([f('email', [9]), { category: 'face', bbox: { x: 0, y: 0, w: 5, h: 5 }, source: 'vision', confidence: 0.9 }, f('pan', [2])]);
    expect(out.map((x) => x.category)).toEqual(['pan', 'email', 'face']);
  });
});

describe('findingBoxes', () => {
  it('gives one box per line, covering the words on that line', () => {
    const words = layout(['aaa bbb', 'ccc ddd', 'eee']);
    const boxes = findingBoxes(f('name', [words[1].id, words[2].id, words[3].id]), words);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toEqual({ x: words[1].bbox.x, y: words[1].bbox.y, w: words[1].bbox.w, h: words[1].bbox.h });
    expect(boxes[1].w).toBe(words[3].bbox.x + words[3].bbox.w - words[2].bbox.x);
  });
  it('masks the lines of an address as one block, ragged ends and line gaps included', () => {
    const words = layout(['12 Fake Street', 'Town', 'Testville 560001']);
    const boxes = findingBoxes(f('address', words.map((w) => w.id)), words);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].y).toBe(words[0].bbox.y);
    expect(boxes[0].y + boxes[0].h).toBe(words[words.length - 1].bbox.y + words[words.length - 1].bbox.h);
    expect(boxes[0].w).toBe(Math.max(...words.map((w) => w.bbox.x + w.bbox.w)) - Math.min(...words.map((w) => w.bbox.x)));
  });
  it('keeps address lines that are far apart as separate blocks', () => {
    const words = layout(['12 Fake Street', { text: 'Testville 560001', y: 300 }]);
    expect(findingBoxes(f('address', words.map((w) => w.id)), words)).toHaveLength(2);
  });
  it('leaves out an unsure speck far from the value it sits beside (a hologram, a banner)', () => {
    const words = layout(['RAHUL GUPTA']);
    const speck = { id: 99, text: 'F', bbox: { x: 400, y: 20, w: 5, h: 30 }, line: 0, conf: 30 };
    const boxes = findingBoxes(f('name', [...words.map((w) => w.id), 99]), [...words, speck]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].w).toBe(110);
    // ...but a word with no confidence figure (a PDF text layer) or a confident one is never dropped
    const far = { ...speck, conf: 95, bbox: { x: 400, y: 20, w: 50, h: 20 }, text: 'KUMAR' };
    const kept = findingBoxes(f('name', [...words.map((w) => w.id), 99]), [...words, far]);
    expect(kept.some((b) => b.x <= 400 && b.x + b.w >= 450)).toBe(true);
    // (far apart on the line, it gets a box of its own: no bar over the gap between them)
    expect(kept).toHaveLength(2);
  });
  it('returns the box of a box finding', () => {
    const box = { x: 1, y: 2, w: 3, h: 4 };
    expect(findingBoxes({ category: 'qr', bbox: box, source: 'vision', confidence: 1 }, [])).toEqual([box]);
  });
});
