// Position-based masks for bilingual Indian cards. Aadhaar prints the name twice (regional script above the
// English name) and the address twice (a regional block beside the English one). With English-only OCR the
// regional lines come out as garbage or nothing, so the text rules cannot see them; they are found here by
// where script is: text-like ink lines between the header and the date of birth, and the ink block next to
// the English address. Pure functions over an ink map and the OCR words, tested in Node.
import { config } from '../../../config';
import { buildLines, unionBox, type Line } from '../text';
import type { BBox, Finding, Word } from '../types';
import { clearBoxes, inkLines, type Ink } from './ink';
import { containment } from './geometry';

const GOV = /government\s+of\s+india|govt\.?\s+of\s+india|भारत\s*सरकार|unique\s+identification|authority\s+of\s+india|aadhaar|aadhar|आधार|uidai/i;
const DOB = /\bdob\b|d\.o\.b|year\s+of\s+birth|date\s+of\s+birth|जन्म|dob\s*:/i;

const lineText = (l: Line) => l.words.map((w) => w.text).join(' ');

export interface LayoutInput {
  words: Word[];
  page: { width: number; height: number };
  ink: Ink;
  /** Boxes of findings already made (names, addresses, QR codes): not repeated, and QR codes bound the search. */
  existing: { category: string; boxes: BBox[] }[];
  enabled: (category: string) => boolean;
}

/** Share of a box covered by the union of other boxes (checked on each in turn: enough for lines). */
function covered(box: BBox, others: BBox[]): number {
  return others.reduce((m, o) => Math.max(m, containment(box, o)), 0);
}

/**
 * Aadhaar front: text-like ink lines between the header block and the date of birth line (at most
 * `maxNameLines`, nearest the date first) are the regional name and the English name. Lines a name finding
 * already covers almost completely are skipped; a line OCR read only in part (garbled script) is still
 * masked whole.
 */
export function aadhaarFrontNameLines(input: LayoutInput): Finding[] {
  if (!input.enabled('name')) return [];
  const lines = buildLines(input.words);
  const dob = lines.find((l) => DOB.test(lineText(l)));
  if (!dob) return [];
  const above = lines.filter((l) => l.bbox.y + l.bbox.h <= dob.bbox.y + dob.bbox.h * 0.3);
  const header = [...above].reverse().find((l) => GOV.test(lineText(l)));
  const top = header ? header.bbox.y + header.bbox.h : Math.max(0, dob.bbox.y - dob.height * 6);
  const bottom = dob.bbox.y;
  if (bottom - top < dob.height * 0.9) return [];
  // Only the text column: from the date's left edge outwards, stopping at a QR code that shares these rows.
  let x0 = Math.max(0, dob.bbox.x - dob.height);
  let x1 = input.page.width;
  let left = x0;
  for (const e of input.existing) {
    if (e.category !== 'qr' && e.category !== 'face') continue;
    for (const b of e.boxes) {
      if (!(b.y < bottom && b.y + b.h > top)) continue;
      if (b.x > x0 && e.category === 'qr') x1 = Math.min(x1, b.x - dob.height * 0.3);
      // a photo to the left of the text column: the name lines start to its right
      if (b.x + b.w / 2 < (x0 + x1) / 2 && e.category === 'face') left = Math.max(left, b.x + b.w + dob.height * 0.3);
    }
  }
  x0 = left;
  if (x1 - x0 < dob.height * 4) return [];
  const band = { x: x0, y: top, w: x1 - x0, h: bottom - top };
  // Text OCR read confidently is not what we are after; QR and photo areas are cleared by the caller.
  const found = inkLines(input.ink, band, { minRowShare: config.vision.layout.minInkRowShare, minHeight: dob.height * 0.45, maxHeight: dob.height * 2.6, gap: dob.height * 0.18 });
  const nameBoxes = input.existing.filter((e) => e.category === 'name').flatMap((e) => e.boxes);
  return found
    .filter((b) => covered(b, nameBoxes) < 0.9)
    .slice(-config.vision.layout.maxNameLines)
    .map((bbox) => ({ category: 'name' as const, bbox, source: 'template' as const, confidence: 0.6 }));
}

/**
 * Aadhaar back: the regional address block that stands beside the English one. Looks left and right of the
 * English address (as found by the label rules) for text-like ink over the same rows, and masks what
 * it finds. Words OCR read with confidence, and QR codes, are cleared first, so what is left is script
 * OCR could not read.
 */
export function aadhaarBackAddressBlocks(input: LayoutInput): Finding[] {
  if (!input.enabled('address')) return [];
  const english = input.existing.filter((e) => e.category === 'address').flatMap((e) => e.boxes);
  if (!english.length) return [];
  const eng = unionBox(english);
  const lineH = Math.max(8, median(english.map((b) => b.h)));
  const top = Math.max(0, eng.y - lineH * 0.6);
  const bottom = Math.min(input.page.height, eng.y + eng.h + lineH * 0.6);
  const labels = input.words.filter((w) => (w.conf ?? 100) >= 75).map((w) => w.bbox);
  const ink = clearBoxes(input.ink, [...labels, ...input.existing.filter((e) => e.category === 'qr').flatMap((e) => e.boxes)], 2);
  const sides: BBox[] = [
    { x: 0, y: top, w: eng.x - lineH * 0.4, h: bottom - top },
    { x: eng.x + eng.w + lineH * 0.4, y: top, w: input.page.width - eng.x - eng.w - lineH * 0.4, h: bottom - top },
  ];
  const out: Finding[] = [];
  for (const side of sides) {
    if (side.w < lineH * 3) continue;
    const found = inkLines(ink, side, { minRowShare: config.vision.layout.minInkRowShare, minHeight: lineH * 0.45, maxHeight: lineH * 2.6, gap: lineH * 0.2 });
    // A block, not a stray mark: two lines, or one line that is a good part of the English one's width.
    if (found.length < 2 && !(found.length === 1 && found[0].w > eng.w * 0.25)) continue;
    out.push({ category: 'address', bbox: unionBox(found), source: 'template', confidence: 0.55 });
  }
  return out;
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)] ?? 0;
}
