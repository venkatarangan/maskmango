// The judgement part of Double-check, as pure functions: given the words an independent OCR pass read
// from the OUTPUT page, which of them are personal info that should not be there, and which are text
// showing through a mask.
import { config, type CategoryId } from '../../config';
import { detect } from '../detect';
import { detectReadings } from '../detect/readings';
import type { Reading } from '../load/passes';
import { findingBoxes } from '../detect/boxes';
import type { BBox, Word } from '../detect/types';
import { unionBox } from '../detect/text';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Share of `inner`'s area that lies inside `outer` (0..1). */
export function overlapShare(inner: Rect, outer: Rect): number {
  const w = Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y);
  return w > 0 && h > 0 && inner.w * inner.h > 0 ? (w * h) / (inner.w * inner.h) : 0;
}

/** The largest share of `box` covered by any one of `rects`. */
export function maxOverlap(box: Rect, rects: Rect[]): number {
  let best = 0;
  for (const r of rects) best = Math.max(best, overlapShare(box, r));
  return best;
}

export interface PageAnalysisInput {
  /** Words read from the output page (page pixels). */
  words: Word[];
  /** The separate readings the words were combined from (see load/passes.ts), when there are several. */
  readings?: Reading[];
  /** Rects that are masked in the output. */
  masked: Rect[];
  /** Rects of items the user chose to show (switched off). */
  shown: Rect[];
}

export interface RawResidual {
  /** 'visible' = readable text under a mask; otherwise the category of the personal info found. */
  category: CategoryId | 'visible';
  boxes: BBox[];
  bbox: BBox;
  /** How sure the detector is, 0..1. */
  confidence: number;
}

export interface PageAnalysis {
  residuals: RawResidual[];
  /** Findings skipped because they sit on something the user chose to show. */
  excluded: number;
}

const alnum = (t: string) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

export interface AnalyseOptions {
  categories: Partial<Record<CategoryId, boolean>>;
  region?: string;
  /**
   * Words read from small text in a photo (not page text): only the rules count, not labels or templates, and text
   * under a mask is not reported (the page pass already does). Label proximity needs real lines of a document.
   */
  sceneText?: boolean;
}

export function analysePage(input: PageAnalysisInput, options: AnalyseOptions): PageAnalysis {
  const v = config.verify;
  const residuals: RawResidual[] = [];

  // Text that can be read under a mask: confident OCR words lying mostly on a masked rect. One or two
  // stray characters are what OCR makes of noise, so they do not count.
  const leakWords = new Set<number>();
  for (const w of options.sceneText ? [] : input.words) {
    if ((w.conf ?? 0) <= v.leakConfidence || alnum(w.text) < 2) continue;
    if (maxOverlap(w.bbox, input.masked) > v.leakOverlap) {
      leakWords.add(w.id);
      residuals.push({ category: 'visible', boxes: [w.bbox], bbox: w.bbox, confidence: (w.conf ?? 0) / 100 });
    }
  }

  // Personal info in the output: all the detectors over the output's words.
  const found = input.readings ? detectReadings(input.readings, input.words, { enabled: options.categories, region: options.region }) : detect(input.words, { enabled: options.categories, region: options.region });
  const byId = new Map(input.words.map((w) => [w.id, w]));
  let excluded = 0;
  for (const f of found.findings) {
    if (options.sceneText && f.source !== 'rule') continue;
    const ids = f.wordIds ?? [];
    const words = ids.map((id) => byId.get(id)).filter((w): w is Word => !!w);
    if (!words.length) continue;
    // Inside a mask: either already reported above as readable text, or OCR noise on the fill.
    if (words.every((w) => maxOverlap(w.bbox, input.masked) > v.leakOverlap)) continue;
    // On something the user chose to show: not a leak.
    const boxes = findingBoxes(f, input.words);
    if (maxOverlap(unionBox(boxes), input.shown) > v.excludeOverlap) {
      excluded++;
      continue;
    }
    residuals.push({ category: f.category, boxes, bbox: unionBox(boxes), confidence: f.confidence });
  }
  return { residuals, excluded };
}

// Printed words every card of these kinds carries (headings, field labels, slogans): reading them is expected.
const PRINTED = /^(government|india|indian|republic|aadhaar|aadhar|income|tax|department|permanent|account|number|name|father|mother|date|birth|signature|address|passport|surname|given|names|nationality|sex|place|issue|expiry|issued|authority|unique|identification|card|digital|signed|male|female|mera|pehchaan|aam|aadmi|adhikar|help|website|download|vid|virtual|enrolment|enrollment|type|file|code|country|holder|valid|govt|sample|specimen|photo|dob|year)s?$/i;

/**
 * Words of the output page that OCR reads with confidence, are not printed labels or headings, and are not under
 * a mask the person turned off: readable text that remains. Information only: a count, never a verdict.
 */
export function readableRemains(words: Word[], shown: Rect[]): number {
  let n = 0;
  for (const w of words) {
    if ((w.conf ?? 0) < 85 || (w.text.match(/\p{L}/gu) ?? []).length < 4) continue;
    if (PRINTED.test(w.text.replace(/[^\p{L}]/gu, ''))) continue;
    if (maxOverlap(w.bbox, shown) >= 0.5) continue;
    n++;
  }
  return n;
}
