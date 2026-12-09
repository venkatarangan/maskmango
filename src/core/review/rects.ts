// The pixel rectangles behind review items. One function feeds the viewer, the export and the
// double-check, so what you see is what is written to the file.
import { findingBoxes } from '../detect/boxes';
import type { Word } from '../detect/types';
import { exactRect, padBox, type IntRect, type RedactStyle } from '../redact';
import { isManual, type ReviewItem } from './model';

export interface ItemRect {
  itemId: number;
  rect: IntRect;
  manual: boolean;
  enabled: boolean;
}

/** Rects (one per text line, or the single drawn/detected box) for each item of a page. */
export function pageRects(items: readonly ReviewItem[], words: Word[], style: Pick<RedactStyle, 'paddingRatio' | 'minPaddingPx'>, size: { width: number; height: number }): ItemRect[] {
  const out: ItemRect[] = [];
  for (const item of items) {
    const manual = isManual(item);
    // Hand-drawn boxes and detected pictures (QR codes, faces) are used as they are: the detector already
    // grew them, and a padding that scales with the box would swallow a large photo's surroundings.
    const exact = manual || item.finding.source === 'vision';
    for (const box of findingBoxes(item.finding, words)) {
      const rect = exact ? exactRect(box, size) : padBox(box, style, size);
      if (rect.w > 0 && rect.h > 0) out.push({ itemId: item.id, rect, manual, enabled: item.enabled });
    }
  }
  return out;
}
