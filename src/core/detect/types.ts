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
  /**
   * Only in a reading made from a quarter-turned copy of the page (sideways print: a passport data page scanned on
   * its side): `bbox` is in that copy's frame, so lines run left to right for the detectors, and this is the box on the
   * page. The page's own word list never carries it.
   */
  pageBox?: BBox;
  /** A page word read from a quarter-turned copy: its line runs top to bottom on the page, so its box is tall and narrow. */
  sideways?: boolean;
}

export type FindingSource = 'rule' | 'label' | 'template' | 'vision' | 'ner' | 'gemini-nano' | 'qwen' | 'verify' | 'manual' | 'picked';

/** Something to mask: either words (text findings) or a box (faces, QR codes, hand-drawn). */
export interface Finding {
  category: CategoryId;
  wordIds?: number[];
  bbox?: BBox;
  /** Boxes (one per line) cut down to the ink of the page, replacing those of the words: see vision/snap.ts. */
  snapped?: BBox[];
  /** What part of a document the finding is, when that matters beyond its category: 'mrz' for the machine-readable lines of a passport. */
  field?: 'mrz';
  /** A box (`bbox`) placed on a quarter-turned reading: its text runs down the page, so its thickness is its width. */
  sideways?: boolean;
  source: FindingSource;
  /** 0..1 */
  confidence: number;
}
