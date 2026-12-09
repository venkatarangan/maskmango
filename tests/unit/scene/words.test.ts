import { describe, expect, it } from 'vitest';
import { addSceneWords, numericLineFindings } from '../../../src/core/detect/scene/words';
import type { SceneWord } from '../../../src/core/detect/scene/engine';
import type { Word } from '../../../src/core/detect/types';

const sw = (text: string, line: number, x = 0): SceneWord => ({ text, conf: 80, bbox: { x, y: line * 20, w: 30, h: 10 }, line });

describe('scene words joined to the page words', () => {
  const page: Word[] = [{ id: 0, text: 'a', bbox: { x: 0, y: 0, w: 5, h: 5 }, line: 0 }, { id: 5, text: 'b', bbox: { x: 0, y: 0, w: 5, h: 5 }, line: 3 }];
  it('keeps the detected line box', () => {
    const lineBox = { x: 0, y: 0, w: 99, h: 9 };
    expect(addSceneWords([], [{ ...sw('1', 0), lineBox }]).words[0].lineBox).toEqual(lineBox);
  });
  it('continues ids and line numbers, one new line per scene line', () => {
    const { words } = addSceneWords(page, [sw('CALL', 7), sw('555', 7, 40), sw('SHOP', 2)]);
    expect(words.map((w) => w.id)).toEqual([6, 7, 8]);
    expect(words.map((w) => w.line)).toEqual([4, 4, 5]);
    expect(words[0].conf).toBe(80);
  });
  it('leaves out empty and zero-size words', () => {
    const { words } = addSceneWords([], [sw('  ', 0), { ...sw('x', 0), bbox: { x: 0, y: 0, w: 0, h: 5 } }, sw('ok', 1)]);
    expect(words.map((w) => w.text)).toEqual(['ok']);
  });
});

describe('a line of digits on a sign', () => {
  const rule = { minDigits: 9, minShare: 0.75 };
  const line = (...texts: string[]): Word[] => texts.map((t, i) => ({ id: i, text: t, bbox: { x: 100 + i * 60, y: 50, w: 50, h: 10 }, line: 1 }));
  it('is a phone number even when digits are split and some letters crept in', () => {
    const f = numericLineFindings(line('98765', '4321O'), rule);
    expect(f).toHaveLength(1);
    expect(f[0].category).toBe('phone');
    expect(f[0].source).toBe('vision');
    expect(numericLineFindings(line('9876', '5432', 'l0'), rule)).toHaveLength(1);
  });
  it('masks the line a character and a half beyond the words at both ends (the ends are what is missed)', () => {
    const [f] = numericLineFindings(line('98765', '43210'), rule);
    const char = 110 / 10; // the words span 110 px for 10 characters
    expect(f.bbox!.x).toBeCloseTo(100 - 1.5 * char);
    expect(f.bbox!.x + f.bbox!.w).toBeCloseTo(210 + 1.5 * char);
    expect(f.bbox!.y).toBe(50);
    expect(f.bbox!.h).toBe(10);
  });
  it('also covers the detected line when that is wider', () => {
    const words = line('98765', '43210').map((w) => ({ ...w, lineBox: { x: 60, y: 44, w: 200, h: 24 } }));
    const [f] = numericLineFindings(words, rule);
    expect(f.bbox).toMatchObject({ x: 60, y: 44, h: 24 });
    expect(f.bbox!.x + f.bbox!.w).toBeGreaterThanOrEqual(260);
  });
  it('skips a line whose digits a rule already masked', () => {
    const words = line('Ph', '98765', '43210');
    expect(numericLineFindings(words, rule, new Set([1, 2]))).toHaveLength(0);
    expect(numericLineFindings(words, rule, new Set([1]))).toHaveLength(1);
  });
  it('ignores short numbers and mostly-letter lines', () => {
    expect(numericLineFindings(line('12345678'), rule)).toHaveLength(0);
    expect(numericLineFindings(line('SHOP', 'NO', '123456789'), rule)).toHaveLength(0);
  });
  it('treats each line separately', () => {
    const words: Word[] = [...line('98765', '43210'), { id: 9, text: '12345', bbox: { x: 0, y: 30, w: 30, h: 10 }, line: 2 }];
    expect(numericLineFindings(words, rule)).toHaveLength(1);
  });
});
