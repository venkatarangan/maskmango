import type { CategoryId } from '../../config';

export type { CategoryId };

/** Axis-aligned box in page pixels (top-left origin). */
export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One word from the PDF text layer or OCR. `id` is what LLM layers refer to; they never return coordinates. */
export interface Word {
  id: number;
  text: string;
  bbox: BBox;
  /** Index of the text line this word belongs to. */
  line: number;
  /** OCR confidence 0..100; absent for words from a PDF text layer. */
  conf?: number;
  /** Small-text words read in a photo: the box of the whole detected line they belong to. */
  lineBox?: BBox;
}

export type FindingSource = 'rule' | 'label' | 'template' | 'vision' | 'ner' | 'gemini-nano' | 'qwen' | 'verify' | 'manual';

/** Something to mask: either words (text findings) or a box (faces, QR codes, hand-drawn). */
export interface Finding {
  category: CategoryId;
  wordIds?: number[];
  bbox?: BBox;
  source: FindingSource;
  /** 0..1 */
  confidence: number;
}
