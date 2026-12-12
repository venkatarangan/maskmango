// The pixel rectangles behind review items. One function feeds the viewer, the export and the
// double-check, so what you see is what is written to the file.
import { findingBoxes } from '../detect/boxes';
import type { Word } from '../detect/types';
import { exactRect, padBoxAvoiding, type IntRect, type RedactStyle } from '../redact';
import { isManual, isUserAdded, type ReviewItem } from './model';

export interface ItemRect {
  itemId: number;
  rect: IntRect;
  manual: boolean;
  enabled: boolean;
}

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
    for (const box of findingBoxes(item.finding, words)) {
      const rect = exact ? exactRect(box, size) : padBoxAvoiding(box, item.finding.field === 'mrz' ? { ...style, paddingRatio: style.paddingRatio * 2.5, minPaddingPx: style.minPaddingPx * 1.5 } : style, size, near(box));
      if (rect.w > 0 && rect.h > 0) out.push({ itemId: item.id, rect, manual: isUserAdded(item), enabled: item.enabled });
    }
  }
  return out;
}
