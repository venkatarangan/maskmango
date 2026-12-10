// Approximate string matching for OCR text: edit distance that knows which characters OCR confuses, and
// approximate substring search (headers and labels that OCR garbles by a character or two). Pure.

/** Pairs of characters OCR swaps for each other (lower case; compared case-insensitively). A swap costs half an edit. */
const CONFUSABLE_PAIRS = ['o0', 'oq', 'od', '0q', '0d', 'il', 'i1', 'l1', 'i|', 'l|', '1|', 'z2', 's5', 'b8', 'g6', 'g9', 'q9', 'uv', 'nm', 'nh', 'sb', 'rb', 'cd', 'ao', 'ae', 'ec', 'vy'];
const CONFUSABLE = new Set<string>(CONFUSABLE_PAIRS.flatMap((p) => [p, p[1] + p[0]]));

/** Substitution cost between two characters: 0 equal, 0.5 look-alikes, 1 otherwise. */
export function substitutionCost(a: string, b: string): number {
  if (a === b) return 0;
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x === y) return 0;
  return CONFUSABLE.has(x + y) ? 0.5 : 1;
}

/** Plain Levenshtein distance (insert, delete, substitute all cost 1). Gives up early above `max`. */
export function levenshtein(a: string, b: string, max = Infinity): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Edit distance where look-alike substitutions (O/0, I/l/1, n/m, a/o ...) cost 0.5, so "Mame" is 0.5 from "Name". */
export function ocrDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + substitutionCost(a[i - 1], b[j - 1])));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * How many edits a keyword of this length may be off by and still be recognised: none for 1-3 letters
 * (only look-alike swaps, see `ocrDistance`), 1 for 4-9, 2 for 10-16, 3 beyond.
 */
export function allowedEdits(length: number): number {
  if (length <= 3) return 0.5;
  if (length <= 9) return 1;
  if (length <= 16) return 2;
  return 3;
}

/** Lower-case letters only ("Father's Name" -> "fathersname"). Digits are kept out: labels have none. */
export const squash = (text: string): string => text.toLowerCase().replace(/[^\p{L}]/gu, '');

/** Like `squash`, but digits OCR mistakes for letters become those letters first ("D0B" -> "dob"), the others are dropped. */
export const squashLoose = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[0158]/g, (d) => ({ '0': 'o', '1': 'l', '5': 's', '8': 'b' })[d]!)
    .replace(/[^\p{L}]/gu, '');

/** Same, but digits stay (for numbers): upper-case letters and digits only. */
export const squashAlnum = (text: string): string => text.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Smallest ocrDistance between `needle` and any substring of `haystack` (Sellers' algorithm), so a header
 * garbled on either side ("GOVERNMENTORIND" for "governmentofindia") still matches.
 */
export function substringDistance(haystack: string, needle: string): number {
  if (!needle) return 0;
  let prev = Array.from({ length: needle.length + 1 }, (_, i) => i);
  let best = prev[needle.length];
  for (let i = 1; i <= haystack.length; i++) {
    const cur = [0];
    for (let j = 1; j <= needle.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + substitutionCost(haystack[i - 1], needle[j - 1])));
    if (cur[needle.length] < best) best = cur[needle.length];
    prev = cur;
  }
  return best;
}

/**
 * Does the (squashed) text contain the keyword, allowing OCR slips? `keyword` is plain words ("income tax
 * department"); the text is squashed the same way. Keywords under 5 letters must match exactly (too many
 * false alarms otherwise).
 */
export function fuzzyIncludes(text: string, keyword: string): boolean {
  const k = squash(keyword);
  const h = squash(text);
  if (!k || !h) return false;
  if (h.includes(k)) return true;
  if (k.length < 5) return false;
  return substringDistance(h, k) <= allowedEdits(k.length);
}
