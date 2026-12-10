// A last check on what detection found: a mask for a name, a date or a number is a line or two of print. One box several
// line heights tall is a template or a noisy reading that ran over a header, a title or a neighbouring field (a card
// photographed in poor light gave a name mask over "Government of India" and the name together). Such a finding is
// dropped; addresses (blocks of lines), faces, codes and signatures are tall by nature and are left alone.
import { findingBoxes } from './boxes';
import type { Finding, Word } from './types';

const TALL_BY_NATURE = new Set<string>(['address', 'face', 'qr', 'signature', 'vehicle_plate']);

/** Median height of the words OCR read with some confidence; 0 when there are too few to judge by. */
export function medianLineHeight(words: Word[]): number {
  const hs = words.filter((w) => !w.sideways && (w.conf ?? 100) >= 50 && (w.text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 2 && w.bbox.h > 0).map((w) => w.bbox.h).sort((a, b) => a - b);
  return hs.length >= 4 ? hs[Math.floor(hs.length / 2)] : 0;
}

/** The findings without the ones whose mask is taller than `maxLines` line heights (and is not a block by nature). */
export function boundTallBoxes(findings: Finding[], words: Word[], maxLines = 3): Finding[] {
  const line = medianLineHeight(words);
  if (!line) return findings;
  return findings.filter((f) => {
    if (TALL_BY_NATURE.has(f.category)) return true;
    const boxes = findingBoxes(f, words);
    // a line read from a quarter-turned copy runs down the page: its thickness is the box's width
    const ids = new Set(f.wordIds ?? []);
    const sideways = f.sideways || (ids.size > 0 && words.some((w) => w.sideways && ids.has(w.id)));
    return !boxes.some((b) => (sideways ? b.w : b.h) > line * maxLines);
  });
}
