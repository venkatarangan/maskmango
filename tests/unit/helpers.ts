import type { Word } from '../../src/core/detect/types';

export interface LineSpec {
  text: string;
  x?: number;
  y?: number;
  h?: number;
}

/**
 * Synthetic page layout for detector tests. Lines are 20 px high, 30 px apart; characters are 10 px
 * wide; a single space is a 10 px gap and three or more spaces make an 80 px gap (a table column).
 */
export function layout(specs: (string | LineSpec)[], startId = 0): Word[] {
  const words: Word[] = [];
  let id = startId;
  let nextY = 20;
  specs.forEach((spec, line) => {
    const s = typeof spec === 'string' ? { text: spec } : spec;
    const h = s.h ?? 20;
    const y = s.y ?? nextY;
    nextY = y + h + 10;
    let x = s.x ?? 20;
    const parts = s.text.split(/( {1,})/);
    for (const part of parts) {
      if (!part) continue;
      if (/^ +$/.test(part)) {
        x += part.length >= 3 ? 80 : 10;
        continue;
      }
      const w = part.length * 10;
      words.push({ id: id++, text: part, bbox: { x, y, w, h }, line });
      x += w;
    }
  });
  return words;
}

export const textOf = (words: Word[], ids: number[] | undefined) => (ids ?? []).map((i) => words.find((w) => w.id === i)!.text).join(' ');
