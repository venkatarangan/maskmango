import { describe, expect, it } from 'vitest';
import { keepCut } from '../../../src/core/review/keep';
import { ReviewModel } from '../../../src/core/review/model';
import { rangeLines, wordAt } from '../../../src/core/review/text';

const word = (id: number, text: string, x: number, line = 0, w = text.length * 10) => ({ id, line, text, bbox: { x, y: line * 20, w, h: 10 } });

describe('keep the last 4 visible', () => {
  it('cuts in the gap before the last group', () => {
    expect(keepCut([word(1, '2345', 0), word(2, '6789', 50), word(3, '0124', 100)])).toBe(95);
  });
  it('cuts inside one long word, a little to the safe side of the estimate', () => {
    const cut = keepCut([word(1, '123456789012', 0)])!;
    expect(cut).toBeGreaterThan(80); // the eighth digit is covered
    expect(cut).toBeLessThan(90); // the last three at least stay readable
  });
  it('counts back over more than one group', () => {
    expect(keepCut([word(1, '123456', 0), word(2, '7', 70), word(3, '90', 100)])).toBeCloseTo(52.5);
  });
  it('is offered for a Social Security number, which is not a date', () => {
    expect(keepCut([word(1, '123-45-6789', 0)])).not.toBeNull();
  });
  it('is not offered for short numbers, words, or text over two lines', () => {
    expect(keepCut([word(1, '1234567', 0)])).toBeNull();
    expect(keepCut([word(1, '14/08/1990', 0)])).toBeNull();
    expect(keepCut([word(1, '1990-08-14', 0)])).toBeNull();
    expect(keepCut([word(1, 'ABCPK1234F', 0)])).toBeNull();
    expect(keepCut([word(1, '2345', 0), word(2, '67890124', 0, 1)])).toBeNull();
  });
});

describe('words on the page', () => {
  const words = [word(1, 'one', 0), word(2, 'two', 40), word(3, 'three', 0, 1), word(4, 'four', 60, 1), word(5, 'five', 0, 2)];
  it('finds the word under a point', () => {
    expect(wordAt(words, 45, 5)?.word.text).toBe('two');
    expect(wordAt(words, 45, 16)).toBeNull();
    expect(wordAt(words, 45, 13, 4)?.word.text).toBe('two');
  });
  it('takes everything between two words, either way round', () => {
    const texts = (l: { text: string }[][]) => l.map((w) => w.map((x) => x.text).join(' '));
    expect(texts(rangeLines(words, words[1], words[3]))).toEqual(['two', 'three four']);
    expect(texts(rangeLines(words, words[3], words[1]))).toEqual(['two', 'three four']);
  });
});

describe('a drawn box on every page', () => {
  it('copies in proportion, once, as one undoable step', () => {
    const model = new ReviewModel(
      [
        { width: 100, height: 100 },
        { width: 200, height: 100 },
        { width: 100, height: 100 },
      ],
      [[], [], []],
    );
    const box = model.addManual(0, { x: 10, y: 10, w: 20, h: 10 })!;
    expect(model.copyToAll(0, box.id)).toBe(2);
    expect(model.items(1)[0].finding.bbox).toEqual({ x: 20, y: 10, w: 40, h: 10 });
    expect(model.copyToAll(0, box.id)).toBe(0);
    model.undo();
    expect(model.items(1)).toHaveLength(0);
    expect(model.items(0)).toHaveLength(1);
  });
});
