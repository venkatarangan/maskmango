// The "Page text" view (advanced editing): the words read from a page as lines, what a tap on a word changes, and
// finding a value on a page. Pure functions; masks are judged by where they sit, so every kind of mask counts
// (detected, drawn or picked from the text).
import type { BBox, Word } from '../detect/types';
import { unionBox } from '../detect/text';
import type { ItemRect } from './rects';

const letters = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

/** Lines of the page, top to bottom, words left to right. Specks OCR made of noise are left out. */
export function textLines(words: Word[]): Word[][] {
  const byLine = new Map<number, Word[]>();
  for (const w of words) {
    if (!w.text.trim() || (w.conf !== undefined && w.conf < 20 && letters(w.text).length < 2)) continue;
    const list = byLine.get(w.line);
    if (list) list.push(w);
    else byLine.set(w.line, [w]);
  }
  const lines = [...byLine.values()].map((l) => l.sort((a, b) => a.bbox.x - b.bbox.x));
  const top = (l: Word[]) => Math.min(...l.map((w) => w.bbox.y + w.bbox.h / 2));
  return lines.sort((a, b) => top(a) - top(b));
}

/** The items whose rect holds the middle of the word. */
export function itemsOver(word: Word, rects: ItemRect[]): ItemRect[] {
  const x = word.bbox.x + word.bbox.w / 2;
  const y = word.bbox.y + word.bbox.h / 2;
  return rects.filter((r) => x >= r.rect.x && x <= r.rect.x + r.rect.w && y >= r.rect.y && y <= r.rect.y + r.rect.h);
}

export const isMasked = (word: Word, rects: ItemRect[]): boolean => itemsOver(word, rects).some((r) => r.enabled);

export interface MaskPlan {
  enable: number[];
  disable: number[];
  /** Masks the user added from the text are taken away again, not just switched off. */
  remove: number[];
  add: BBox[];
}

/**
 * What a tap on these words (one word, or a line) does. All masked: they are shown. Otherwise they are masked, by
 * switching back on the masks already there and adding one over the rest.
 */
export function planToggle(words: Word[], rects: ItemRect[], picked: ReadonlySet<number>): MaskPlan {
  const plan: MaskPlan = { enable: [], disable: [], remove: [], add: [] };
  if (!words.length) return plan;
  if (words.every((w) => isMasked(w, rects))) {
    const ids = new Set(words.flatMap((w) => itemsOver(w, rects).filter((r) => r.enabled).map((r) => r.itemId)));
    for (const id of ids) (picked.has(id) ? plan.remove : plan.disable).push(id);
    return plan;
  }
  const rest: Word[] = [];
  const back = new Set<number>();
  for (const w of words) {
    if (isMasked(w, rects)) continue;
    const off = itemsOver(w, rects);
    if (off.length) off.forEach((r) => back.add(r.itemId));
    else rest.push(w);
  }
  plan.enable = [...back];
  if (rest.length) plan.add = [unionBox(rest.map((w) => w.bbox))];
  return plan;
}

/**
 * Every place the text is found, line by line: capitals, spaces and punctuation do not matter ("9876543210" finds
 * "98765 43210"). A match takes the whole words it touches. Under two letters or digits, nothing is searched.
 */
export function findMatches(words: Word[], query: string): Word[][] {
  const q = letters(query);
  if (q.length < 2) return [];
  const out: Word[][] = [];
  for (const line of textLines(words)) {
    let text = '';
    const owner: number[] = [];
    line.forEach((w, i) => {
      const t = letters(w.text);
      text += t;
      for (let k = 0; k < t.length; k++) owner.push(i);
    });
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) out.push(line.slice(owner[at], owner[at + q.length - 1] + 1));
  }
  return out;
}

/** RGBA pixels with no contrast to speak of: a word of the stored text that cannot be seen there. */
export function isBlank(data: Uint8ClampedArray): boolean {
  let lo = 255;
  let hi = 0;
  for (let p = 0; p < data.length; p += 4) {
    const g = (data[p] * 3 + data[p + 1] * 6 + data[p + 2]) / 10;
    if (g < lo) lo = g;
    if (g > hi) hi = g;
  }
  return hi - lo < 24;
}
