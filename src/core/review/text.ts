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
export function findMatches(words: Word[], query: string, whole = false): Word[][] {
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
    // `whole`: the match must start where a word starts and end where one ends ("an" is not found in "Anand")
    let last = '';
    const fits = (at: number) => !whole || (owner[at - 1] !== owner[at] && owner[at + q.length] !== owner[at + q.length - 1]);
    for (let at = text.indexOf(q); at >= 0; ) {
      const ok = fits(at);
      const key = `${owner[at]}-${owner[at + q.length - 1]}`;
      // the same words once only, however often the text occurs in them ("an" in "Anand")
      if (ok && key !== last) {
        out.push(line.slice(owner[at], owner[at + q.length - 1] + 1));
        last = key;
      }
      at = text.indexOf(q, at + (ok ? q.length : 1));
    }
  }
  return out;
}

/** Letters and digits in a piece of text: what a search goes by. */
export const letterCount = (text: string): number => letters(text).length;

/**
 * Words pressed one after another make one value (a name, a number in groups): the earlier run with this word added
 * when they touch on the line, otherwise the word alone.
 */
export function joinRun(line: Word[], run: Word[], word: Word): Word[] {
  const at = (w: Word) => line.findIndex((l) => l.id === w.id);
  const held = run.map(at);
  const i = at(word);
  if (!held.length || held.includes(-1) || i < 0) return [word];
  const first = Math.min(...held);
  const last = Math.max(...held);
  return i === first - 1 || i === last + 1 ? line.slice(Math.min(first, i), Math.max(last, i) + 1) : [word];
}

/** The word under a point of the page (with `slop` of extra reach), and its line. The smallest wins. */
export function wordAt(words: Word[], x: number, y: number, slop = 0): { word: Word; line: Word[] } | null {
  let best: { word: Word; line: Word[] } | null = null;
  for (const line of textLines(words)) {
    for (const word of line) {
      const b = word.bbox;
      if (x < b.x - slop || x > b.x + b.w + slop || y < b.y - slop || y > b.y + b.h + slop) continue;
      if (!best || b.w * b.h < best.word.bbox.w * best.word.bbox.h) best = { word, line };
    }
  }
  return best;
}

/** Everything from one word to another in reading order (both included), line by line; empty if either is missing. */
export function rangeLines(words: Word[], from: Word, to: Word): Word[][] {
  const lines = textLines(words);
  const flat = lines.flat();
  const a = flat.findIndex((w) => w.id === from.id);
  const b = flat.findIndex((w) => w.id === to.id);
  if (a < 0 || b < 0) return [];
  const inside = new Set(flat.slice(Math.min(a, b), Math.max(a, b) + 1).map((w) => w.id));
  return lines.map((l) => l.filter((w) => inside.has(w.id))).filter((l) => l.length);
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
