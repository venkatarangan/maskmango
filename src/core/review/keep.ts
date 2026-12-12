// "Keep the last 4 visible" for a long number (Aadhaar, account or card number): where the mask has to stop.
// Pure geometry from the word boxes. It errs towards hiding more: a digit too few on show is harmless.
import { config } from '../../config';
import type { Word } from '../detect/types';

const DIGIT = /\p{N}/u;
const ALNUM = /[\p{L}\p{N}]/u;
/** How wide a character is against a digit: separators are narrow. */
const weight = (c: string) => (ALNUM.test(c) ? 1 : 0.5);

/**
 * The x (page pixels) at which the mask over these words ends so that the last `keep` digits stay readable, or
 * null when the words are not a long number on one line.
 */
export function keepCut(words: Word[], keep = config.review.keepLast): number | null {
  if (!words.length || words.some((w) => w.sideways || w.line !== words[0].line)) return null;
  const sorted = [...words].sort((a, b) => a.bbox.x - b.bbox.x);
  // a date is eight digits too (14/08/1990, 1990-08-14); a Social Security number (123-45-6789) is not one
  if (/\b(\d{1,2}[/.-]\d{1,2}[/.-](\d{4}|\d{2})|\d{4}[/.-]\d{1,2}[/.-]\d{1,2})\b/.test(sorted.map((w) => w.text).join(' '))) return null;
  const chars = sorted.flatMap((w) => [...w.text]);
  const digits = chars.filter((c) => DIGIT.test(c)).length;
  if (digits < config.review.keepMinDigits || digits < 0.7 * chars.filter((c) => ALNUM.test(c)).length) return null;

  let left = keep;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const w = sorted[i];
    const text = [...w.text];
    const here = text.filter((c) => DIGIT.test(c)).length;
    if (here < left) {
      left -= here;
      continue;
    }
    // the kept digits start in this word: exactly at its start (cut in the gap before it) or part way in
    let at = text.length;
    for (let n = 0; n < left; ) if (DIGIT.test(text[--at])) n++;
    if (at === 0) {
      const before = sorted[i - 1];
      return before ? (before.bbox.x + before.bbox.w + w.bbox.x) / 2 : null;
    }
    const sum = (list: string[]) => list.reduce((n, c) => n + weight(c), 0);
    const unit = w.bbox.w / sum(text);
    // a quarter of a digit further than the estimate, so that no fifth digit shows
    return w.bbox.x + unit * (sum(text.slice(0, at)) + 0.25);
  }
  return null;
}
