// The pixel rectangles behind review items. One function feeds the viewer, the export and the
// double-check, so what you see is what is written to the file.
import { findingBoxes } from '../detect/boxes';
import type { Word } from '../detect/types';
import { exactRect, padBoxAvoiding, type IntRect, type RedactStyle } from '../redact';
import { isManual, isUserAdded, type ReviewItem } from './model';
import { keepCut } from './keep';
import { config } from '../../config';

export interface ItemRect {
  itemId: number;
  rect: IntRect;
  manual: boolean;
  enabled: boolean;
  /** The end of a number left readable beside this rect ("keep last 4 visible"). */
  shown?: IntRect;
}

/** The words an item covers: those it was made from, else those whose middle lies in its box. */
function coveredWords(item: ReviewItem, words: Word[]): Word[] {
  if (item.finding.field === 'mrz') return [];
  if (item.finding.wordIds?.length) return words.filter((w) => item.finding.wordIds!.includes(w.id));
  const boxes = findingBoxes(item.finding, words);
  return words.filter((w) => {
    const x = w.bbox.x + w.bbox.w / 2;
    const y = w.bbox.y + w.bbox.h / 2;
    return boxes.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  });
}

/** Where a mask would end with the last digits kept visible; null when it does not cover one long number. */
export const keepCutFor = (item: ReviewItem, words: Word[]): number | null => (config.review.keepLastCategories.includes(item.finding.category) ? keepCut(coveredWords(item, words)) : null);

/** Rects (one per text line, or the single drawn/detected box) for each item of a page. */
export function pageRects(items: readonly ReviewItem[], words: Word[], style: Pick<RedactStyle, 'paddingRatio' | 'minPaddingPx'>, size: { width: number; height: number }): ItemRect[] {
  const out: ItemRect[] = [];
  // Words OCR is sure of: the margin around a mask stops at them unless they are part of what is masked.
  const sure = words.filter((w) => (w.conf ?? 0) >= 20 && /[\p{L}\p{N}]{2,}/u.test(w.text));
  for (const item of items) {
    const own = new Set(item.finding.wordIds ?? []);
    // The two machine-readable lines are small, dense print that OCR boxes cover poorly: they get a roomier margin.
    const near = (b: { x: number; y: number; w: number; h: number }) => sure.filter((w) => !own.has(w.id) && w.bbox.x < b.x + b.w + 8 && w.bbox.x + w.bbox.w > b.x - 8 && w.bbox.y < b.y + b.h + 8 && w.bbox.y + w.bbox.h > b.y - 8).map((w) => w.bbox);
    const manual = isManual(item);
    // Hand-drawn boxes and detected pictures (QR codes, faces) are used as they are: the detector already
    // grew them, and a padding that scales with the box would swallow a large photo's surroundings.
    const exact = manual || item.finding.source === 'vision';
    const cut = item.keepLast ? keepCutFor(item, words) : null;
    for (const box of findingBoxes(item.finding, words)) {
      const rect = exact ? exactRect(box, size) : padBoxAvoiding(box, item.finding.field === 'mrz' ? { ...style, paddingRatio: style.paddingRatio * 2.5, minPaddingPx: style.minPaddingPx * 1.5 } : style, size, near(box));
      if (!(rect.w > 0 && rect.h > 0)) continue;
      const entry: ItemRect = { itemId: item.id, rect, manual: isUserAdded(item), enabled: item.enabled };
      const end = cut === null ? 0 : Math.ceil(cut);
      if (cut !== null && end > rect.x && end < rect.x + rect.w) {
        entry.rect = { ...rect, w: end - rect.x };
        entry.shown = { ...rect, x: end, w: rect.x + rect.w - end };
      }
      out.push(entry);
    }
  }
  return out;
}
