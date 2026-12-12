import { describe, expect, it } from 'vitest';
import { findMatches, isBlank, planToggle, textLines, joinRun } from '../../../src/core/review/text';
import { ReviewModel } from '../../../src/core/review/model';
import { defaultLabel, isOwnLabel } from '../../../src/core/redact/labels';
import type { ItemRect } from '../../../src/core/review/rects';
import type { Word } from '../../../src/core/detect/types';

const word = (id: number, text: string, x: number, line = 0): Word => ({ id, text, line, bbox: { x, y: 100 + line * 40, w: 50, h: 20 } });
const rect = (itemId: number, x: number, enabled = true, w = 60): ItemRect => ({ itemId, rect: { x, y: 95, w, h: 30 }, manual: false, enabled });
const words = [word(0, 'Call', 0), word(1, '98765', 60), word(2, '43210', 120), word(3, 'Ravi', 0, 1), word(4, 'Kumar', 60, 1)];

describe('textLines', () => {
  it('orders lines top to bottom and words left to right, without specks', () => {
    const lines = textLines([words[4], words[2], words[0], words[3], words[1], { ...word(9, '|', 200), conf: 5 }]);
    expect(lines.map((l) => l.map((w) => w.text).join(' '))).toEqual(['Call 98765 43210', 'Ravi Kumar']);
  });
});

describe('findMatches', () => {
  it('ignores spaces, punctuation and capitals, and takes whole words', () => {
    expect(findMatches(words, '98765-43210').map((m) => m.map((w) => w.id))).toEqual([[1, 2]]);
    expect(findMatches(words, 'vi kum').map((m) => m.map((w) => w.id))).toEqual([[3, 4]]);
  });
  it('does not match across lines, or on one character', () => {
    expect(findMatches(words, '43210 ravi')).toEqual([]);
    expect(findMatches(words, 'r')).toEqual([]);
  });
  it('finds Tamil with its vowel signs', () => {
    expect(findMatches([word(0, 'பெயர்:', 0), word(1, 'கவிதா', 60)], 'கவிதா')).toHaveLength(1);
  });
});

describe('planToggle', () => {
  it('adds one mask over the words that have none', () => {
    const plan = planToggle([words[1], words[2]], [], new Set());
    expect(plan.add).toEqual([{ x: 60, y: 100, w: 110, h: 20 }]);
  });
  it('switches an off mask back on instead of adding another', () => {
    expect(planToggle([words[0]], [rect(7, 0, false)], new Set())).toEqual({ enable: [7], disable: [], remove: [], add: [] });
  });
  it('shows a detected mask by switching it off, and deletes one picked from the text', () => {
    expect(planToggle([words[0]], [rect(7, 0)], new Set()).disable).toEqual([7]);
    expect(planToggle([words[0]], [rect(7, 0)], new Set([7])).remove).toEqual([7]);
  });
});

describe('labels', () => {
  const model = () => new ReviewModel([{ width: 500, height: 500 }], [[{ category: 'phone', bbox: { x: 0, y: 0, w: 10, h: 10 }, source: 'rule', confidence: 1 }]]);

  it('labels every mask in one step, keeps typed ones, and can be undone', () => {
    const m = model();
    m.addPicked([{ page: 0, boxes: [{ x: 20, y: 20, w: 30, h: 10 }] }]);
    m.setLabel(0, 1, '[MY PHONE]');
    m.labelAll((i) => defaultLabel(i.finding.category));
    expect(m.items(0).map((i) => i.label)).toEqual(['[MY PHONE]', '[HIDDEN]']);
    m.undo();
    expect(m.items(0).map((i) => i.label)).toEqual(['[MY PHONE]', undefined]);
    expect(m.lastChange.changes[0].kind).toBe('labelled');
  });
  it('cuts a long label and removes an empty one', () => {
    const m = model();
    m.setLabel(0, 1, 'x'.repeat(80));
    expect(m.items(0)[0].label).toHaveLength(30);
    m.setLabel(0, 1, '  ');
    expect(m.items(0)[0].label).toBeUndefined();
  });
  it('knows its own labels when they are read back, and nothing else', () => {
    const labels = [{ rect: { x: 0, y: 0, w: 100, h: 30 }, text: '[DATE OF BIRTH]' }];
    const at = (text: string, x = 40) => isOwnLabel({ text, bbox: { x, y: 8, w: 20, h: 14 } }, labels);
    expect(at('[DATE')).toBe(true);
    expect(at('BIRTHI')).toBe(true);
    expect(at('9876543210')).toBe(false);
    expect(at('[DATE', 300)).toBe(false);
  });
});

describe('isBlank', () => {
  it('is true for flat pixels and false for print', () => {
    expect(isBlank(new Uint8ClampedArray(40).fill(255))).toBe(true);
    const d = new Uint8ClampedArray(40).fill(255);
    d.set([0, 0, 0, 255]);
    expect(isBlank(d)).toBe(false);
  });
});

describe('pressed words, on all pages', () => {
  const line = ['an', 'Anand', 'Kumar', '98765', '43210'].map((text, i) => ({ id: i + 1, line: 0, text, bbox: { x: i * 60, y: 0, w: 50, h: 10 } }));
  const texts = (m: { text: string }[][]) => m.map((w) => w.map((x) => x.text).join(' '));

  it('whole-word search does not match inside a longer word', () => {
    expect(texts(findMatches(line, 'an'))).toEqual(['an', 'Anand']); // once, though it occurs twice in "Anand"
    expect(texts(findMatches(line, 'an', true))).toEqual(['an']);
    expect(texts(findMatches(line, 'nand', true))).toEqual([]);
    expect(texts(findMatches(line, '9876543210', true))).toEqual(['98765 43210']);
  });

  it('words pressed next to each other make one value', () => {
    const [an, anand, kumar, first] = line;
    expect(joinRun(line, [anand], kumar)).toEqual([anand, kumar]);
    expect(joinRun(line, [kumar], anand)).toEqual([anand, kumar]);
    expect(joinRun(line, [an], first)).toEqual([first]);
    expect(joinRun(line, [], kumar)).toEqual([kumar]);
  });
});
