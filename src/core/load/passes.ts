// Several readings of one page. OCR run in different ways (plain, enlarged and sharpened, with another language
// model) sees different things, and none of them is better everywhere. Each reading keeps its own words and
// lines, so each is searched for personal information on its own (a date misread in one reading cannot spoil the
// lines of another), and the findings are put together at the end: a reading can only ADD findings.
// The page keeps one list of words: the first reading's, plus the words of the other readings that are not the
// same word read again (deduplicated by overlap). Findings of every reading are expressed in ids of that list.
import type { BBox, Word } from '../detect/types';
import { iou } from './geometry';

/** One reading: its own words (own ids and lines, as OCR numbered them) and where each of them is in the page's list. */
export interface Reading {
  words: Word[];
  toPage: Map<number, number>;
}

function overlapShare(inner: BBox, outer: BBox): number {
  const w = Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1e-9, inner.w * inner.h) : 0;
}

/** A word of a quarter-turned reading as the page holds it: its page box, no frame of its own. */
function onPage({ pageBox, ...rest }: Word): Word {
  return { ...rest, bbox: pageBox ?? rest.bbox, sideways: true };
}

const key = (t: string) => t.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The page's word list and, per reading, the mapping of its words into it. Reading 0 is the primary one and is kept whole. */
export function combineReadings(readings: Word[][]): { words: Word[]; readings: Reading[] } {
  const words: Word[] = readings[0] ? readings[0].map((w) => ({ ...w })) : [];
  const out: Reading[] = readings.map((ws, k) => ({ words: ws, toPage: new Map(k === 0 ? ws.map((w) => [w.id, w.id]) : []) }));
  let nextId = Math.max(-1, ...words.map((w) => w.id)) + 1;
  for (let k = 1; k < readings.length; k++) {
    const lineBase = Math.max(-1, ...words.map((w) => w.line)) + 1;
    const known = words.filter((w) => !readings[k].includes(w)); // words of earlier readings, as the page holds them
    for (const own of readings[k]) {
      // A word of a quarter-turned reading is kept where it is on the page (the reading keeps its own frame), and always as a
      // word of its own: what the upright reading made of sideways print is junk whose boxes and lines do not fit it.
      if (own.pageBox) {
        const id = nextId++;
        words.push({ ...onPage(own), id, line: lineBase + own.line });
        out[k].toPage.set(own.id, id);
        continue;
      }
      const w = own;
      let best: Word | null = null;
      let bestScore = 0;
      for (const a of known) {
        const score = Math.max(iou(a.bbox, w.bbox), overlapShare(w.bbox, a.bbox) > 0.6 || overlapShare(a.bbox, w.bbox) > 0.6 ? 0.5 : 0);
        if (score > 0.3 && score > bestScore) {
          best = a;
          bestScore = score;
        }
      }
      // The same word read again maps onto the page's word, unless this reading's box is clearly the tighter one (a
      // word box inflated by noise would mask a neighbour): then the new box is kept too.
      // ...and not when the page's word is a sliver next to this one (a rule read as a number, a few pixels tall): the new box is the word.
      const sliver = best !== null && best.bbox.h < w.bbox.h * 0.4;
      if (best && !sliver && !(key(best.text) === key(w.text) && w.bbox.h < best.bbox.h * 0.7)) {
        out[k].toPage.set(w.id, best.id);
        // ...and a clearly better reading of the same spot replaces the text the page shows for it (junk read from a number)
        if ((w.conf ?? 100) >= (best.conf ?? 100) + 15 && key(w.text).length >= 2) {
          best.text = w.text;
          best.conf = w.conf;
        }
        continue;
      }
      const id = nextId++;
      words.push({ ...w, id, line: lineBase + w.line });
      out[k].toPage.set(w.id, id);
    }
  }
  return { words, readings: out };
}
