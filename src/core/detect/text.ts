// Turns the flat Word[] into lines and searchable text, with a character -> word map so that a regex
// match can be traced back to the words it covers (whole words are masked).
import { config } from '../../config';
import type { BBox, Word } from './types';

export interface Line {
  /** Position of this line in the page's reading order (0 = top). */
  index: number;
  words: Word[]; // left to right
  bbox: BBox;
  /** Median word height, used as "line height" for padding and gap tests. */
  height: number;
}

/** Text plus, for each character, the index (into the line's words) of the word it came from, or -1. */
export interface TextView {
  text: string;
  wordAt: number[];
}

export function unionBox(boxes: BBox[]): BBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)] ?? 0;
}

/** Groups words by their `line` field, orders lines top to bottom and words left to right. */
export function buildLines(words: Word[]): Line[] {
  const byLine = new Map<number, Word[]>();
  for (const w of words) {
    if (!w.text.trim()) continue;
    const list = byLine.get(w.line);
    if (list) list.push(w);
    else byLine.set(w.line, [w]);
  }
  const lines = [...byLine.values()].map((ws) => {
    ws.sort((a, b) => a.bbox.x - b.bbox.x);
    return { words: ws, bbox: unionBox(ws.map((w) => w.bbox)), height: median(ws.map((w) => w.bbox.h)) };
  });
  lines.sort((a, b) => a.bbox.y + a.bbox.h / 2 - (b.bbox.y + b.bbox.h / 2));
  return lines.map((l, index) => ({ ...l, index }));
}

/** The line's words joined by single spaces. */
export function lineView(line: Line): TextView {
  let text = '';
  const wordAt: number[] = [];
  line.words.forEach((w, i) => {
    if (i > 0) {
      text += ' ';
      wordAt.push(-1);
    }
    for (let k = 0; k < w.text.length; k++) wordAt.push(i);
    text += w.text;
  });
  return { text, wordAt };
}

/** Word indices (into line.words) covered by [start, end) of a view, in order. */
export function wordsInRange(view: TextView, start: number, end: number): number[] {
  const seen = new Set<number>();
  for (let i = Math.max(0, start); i < Math.min(end, view.wordAt.length); i++) if (view.wordAt[i] >= 0) seen.add(view.wordAt[i]);
  return [...seen];
}

// ---- OCR confusions (only for validating numbers; displayed text is never altered) ----

const CONFUSION: Record<string, string> = { O: '0', o: '0', I: '1', l: '1', '|': '1', S: '5', B: '8', Z: '2' };

/**
 * The digits a word would be if its look-alike letters were digits ("O" -> 0, "l" -> 1, ...), or null
 * when the word is not number-like: it needs at least half real digits and nothing but digits and
 * look-alikes (a hyphen inside is ignored: "2345-6789-0123").
 */
export function numericForm(word: string): string | null {
  const w = word.replace(/^[^\w|]+|[^\w|]+$/g, '').replace(/-/g, '');
  if (!w) return null;
  let out = '';
  let real = 0;
  for (const ch of w) {
    if (ch >= '0' && ch <= '9') {
      out += ch;
      real++;
    } else if (CONFUSION[ch]) out += CONFUSION[ch];
    else return null;
  }
  return real * 2 >= w.length ? out : null;
}

/** Longest number-like word that may be glued to its neighbours ("1234 5678 9012", "98765 43210"). */
const MAX_GROUP_DIGITS = 6;

/** Windows holding fewer digits than this cannot be any number we look for (the shortest is a 9-digit SSN). */
const MIN_WINDOW_DIGITS = 9;

/**
 * Digit-joined views: consecutive number-like words are concatenated without separators, so a number
 * split across words still matches one regex. Long words (7+ digits) stand alone so unrelated numbers
 * are not glued together. Besides the whole run, every contiguous sub-window of up to
 * `config.detect.digitWindowWords` words is a view too, so a short number stuck to the real one
 * ("1 2345 6789 0124", "2. 2345 6789 0124", "Ref 2024 2345 6789 0124", "4111 1111 1111 1111 12 27")
 * still gets a clean start and end.
 */
export function digitRunViews(line: Line): TextView[] {
  const views: TextView[] = [];
  let run: { i: number; d: string }[] = [];
  const view = (items: { i: number; d: string }[]): TextView => {
    const v: TextView = { text: '', wordAt: [] };
    for (const { i, d } of items) {
      v.text += d;
      for (let k = 0; k < d.length; k++) v.wordAt.push(i);
    }
    return v;
  };
  const flush = () => {
    if (run.length) {
      views.push(view(run));
      const max = Math.min(config.detect.digitWindowWords, run.length - 1);
      for (let len = max; len >= 2; len--) {
        for (let s = 0; s + len <= run.length; s++) {
          const win = run.slice(s, s + len);
          if (win.reduce((n, x) => n + x.d.length, 0) >= MIN_WINDOW_DIGITS) views.push(view(win));
        }
      }
    }
    run = [];
  };
  // Two numbers printed on one line far apart (an e-Aadhaar repeats the number on both halves of its cut-out card) are
  // not one number: a gap wider than a few digits ends the run.
  const farGap = Math.max(4, line.height * 2.5);
  let prev: Word | null = null;
  line.words.forEach((w, i) => {
    const d = numericForm(w.text);
    const gap = prev ? w.bbox.x - (prev.bbox.x + prev.bbox.w) : 0;
    prev = w;
    if (d !== null && gap > farGap) flush();
    if (d === null) {
      flush();
      return;
    }
    if (d.length > MAX_GROUP_DIGITS) {
      flush();
      views.push({ text: d, wordAt: Array(d.length).fill(i) });
      return;
    }
    run.push({ i, d });
  });
  flush();
  return views.filter((v) => v.text);
}
