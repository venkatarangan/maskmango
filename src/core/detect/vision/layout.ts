// Position-based masks for bilingual Indian cards. Aadhaar prints the name twice (regional script above the
// English name) and the address twice (a regional block beside the English one). With English-only OCR the
// regional lines come out as garbage or nothing, so the text rules cannot see them; they are found here by
// where script is: text-like ink lines between the header and the date of birth, and the ink block next to
// the English address. Pure functions over an ink map and the OCR words, tested in Node.
import { config } from '../../../config';
import { buildLines, unionBox, type Line } from '../text';
import type { BBox, Finding, Word } from '../types';
import { clearBoxes, inkLines, toInkBox, type Ink } from './ink';
import { containment } from './geometry';

// "Government" alone is enough: OCR often garbles the rest of the header ("Government ofiladian")
const GOV = /government|govt\.?\s+of\s+india|भारत\s*सरकार|unique\s+identification|authority\s+of\s+india|aadhaar|aadhar|आधार|uidai/i;
const DOB = /\bdob\b|d\.o\.b|year\s+of\s+birth|date\s+of\s+birth|जन्म|dob\s*:/i;
/** A date-of-birth label as OCR may have read it (DOR, D0B, D.O.B). */
const dobLike = (text: string): boolean => DOB.test(text) || text.split(/\s+/).some((t) => /^d[.]?[o0][.]?[bsr8][.:;]?$/i.test(t));

const lineText = (l: Line) => l.words.map((w) => w.text).join(' ');

export interface LayoutInput {
  words: Word[];
  page: { width: number; height: number };
  ink: Ink;
  /** Boxes of findings already made (names, addresses, QR codes): not repeated, and QR codes bound the search. */
  existing: { category: string; boxes: BBox[] }[];
  enabled: (category: string) => boolean;
  /** Bottom edge (page pixels) of a wide colour banner at the top of the card (colourBannerBottom), when there is one. */
  bannerBottom?: number;
}

/**
 * Bottom edge of the colour banner (saffron and green brush strokes on an Aadhaar card, a coloured header) in the
 * top part of a card: rows where a good share of the width is strongly coloured and not dark. Null when none.
 * `rgba` is the page (or a reduced copy; the result is in its pixels).
 */
export function colourBannerBottom(rgba: ArrayLike<number>, width: number, height: number): number | null {
  // Strong colour first; on a dull photo of a card only faint stripes show (not a tint over the whole row: that is the card's background).
  return bannerRows(rgba, width, height, 0.45, 0.12, 1) ?? bannerRows(rgba, width, height, 0.28, 0.1, 0.6);
}

function bannerRows(rgba: ArrayLike<number>, width: number, height: number, minSaturation: number, minShare: number, maxShare: number): number | null {
  const limit = Math.floor(height * 0.4);
  const rows: boolean[] = [];
  for (let y = 0; y < limit; y++) {
    let hit = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max > 80 && (max - min) / max > minSaturation) hit++;
    }
    rows.push(hit >= width * minShare && hit <= width * maxShare);
  }
  // groups of coloured rows (gaps up to 3% of the height join stacked strokes); the first sizeable group is the banner
  const gap = Math.max(2, Math.round(height * 0.03));
  let start = -1;
  let last = -1;
  for (let y = 0; y <= rows.length; y++) {
    if (y < rows.length && rows[y]) {
      if (start < 0) start = y;
      last = y;
    } else if (start >= 0 && (y === rows.length || y - last > gap)) {
      if (last - start + 1 >= Math.max(3, height * 0.02)) return last + 1;
      start = -1;
    }
  }
  return null;
}

/** Share of a box covered by the union of other boxes (checked on each in turn: enough for lines). */
function covered(box: BBox, others: BBox[]): number {
  return others.reduce((m, o) => Math.max(m, containment(box, o)), 0);
}

/**
 * The leftmost stretch of a line of ink: where the ink has a gap wider than `gap` the line goes on as something else
 * (a logo, a ghost photo at the far side of the card), not as more of the name.
 */
function leftSegment(ink: Ink, box: BBox, gap: number): BBox {
  const r = toInkBox(ink, box);
  const g = Math.max(1, Math.round(gap * ink.scale));
  let end = r.x0;
  let miss = 0;
  for (let x = r.x0; x < r.x1; x++) {
    let any = 0;
    for (let y = r.y0; y < r.y1 && !any; y++) any = ink.data[y * ink.width + x];
    if (any) {
      end = x;
      miss = 0;
    } else if (++miss > g && end > r.x0) break;
  }
  return end + 1 >= r.x1 ? box : { x: box.x, y: box.y, w: (end + 1) / ink.scale - box.x, h: box.h };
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
  const dob = lines.find((l) => dobLike(lineText(l)));
  if (!dob) return [];
  const above = lines.filter((l) => l.bbox.y + l.bbox.h <= dob.bbox.y + dob.bbox.h * 0.3);
  const header = [...above].reverse().find((l) => GOV.test(lineText(l)));
  // Without a header OCR could read (brush-stroke lettering often fails): start below the colour banner, and no
  // higher than a few lines above the English name (the regional line is the one just over it).
  const english = input.existing.filter((e) => e.category === 'name').flatMap((e) => e.boxes).filter((b) => b.y < dob.bbox.y && b.y > dob.bbox.y - dob.height * 6);
  const nameTop = english.length ? Math.min(...english.map((b) => b.y)) : 0;
  let top = header ? header.bbox.y + header.bbox.h : Math.max(0, dob.bbox.y - dob.height * 6, english.length ? nameTop - dob.height * 2.6 : 0);
  if (!header && input.bannerBottom !== undefined) top = Math.max(top, input.bannerBottom);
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
  const found = inkLines(input.ink, band, { minRowShare: config.vision.layout.minInkRowShare, minHeight: dob.height * 0.45, maxHeight: dob.height * 2.6, gap: dob.height * 0.18 }).map((b) => leftSegment(input.ink, b, dob.height * 2.5));
  const nameBoxes = input.existing.filter((e) => e.category === 'name').flatMap((e) => e.boxes);
  // A name line is not as wide as the card: a line of ink across most of it is a header or a rule, not a name.
  // The header's letters reach below the box OCR gave its words (descenders, a scan's blur): ink that starts within
  // half a line of the header is the rest of "Government of India", not a name.
  const headerEdge = header ? header.bbox.y + header.bbox.h + header.height * 0.6 : -Infinity;
  return found
    .filter((b) => b.y >= headerEdge)
    .filter((b) => b.w <= input.page.width * 0.6 && b.w >= dob.height * 1.5)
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
  const english = mainAddress(input.existing.filter((e) => e.category === 'address').map((e) => e.boxes));
  if (!english.length) return [];
  const eng = unionBox(english);
  // One English box may be a whole block (stacked lines merged): the line height is that of its words, and at most the
  // block's height over the number of text lines in it (OCR boxes on a soft picture run tall).
  const insideWords = input.words.filter((w) => (w.conf ?? 100) >= 50 && w.bbox.x >= eng.x - 2 && w.bbox.x + w.bbox.w <= eng.x + eng.w + 2 && w.bbox.y >= eng.y - 2 && w.bbox.y + w.bbox.h <= eng.y + eng.h + 2);
  const textLines = Math.max(1, new Set(insideWords.map((w) => w.line)).size);
  const lineH = Math.max(10, Math.min(insideWords.length >= 3 ? median(insideWords.map((w) => w.bbox.h)) * 0.65 : Infinity, english.length > 1 ? median(english.map((b) => b.h)) : eng.h / Math.max(2, textLines - 1)));
  const top = Math.max(0, eng.y - lineH * 0.6);
  const bottom = Math.min(input.page.height, eng.y + eng.h + lineH * 0.6);
  const labels = input.words.filter((w) => (w.conf ?? 100) >= 75).map((w) => w.bbox);
  const ink = clearBoxes(input.ink, [...labels, ...input.existing.filter((e) => e.category === 'qr').flatMap((e) => e.boxes)], 2);
  // The regional block also stands ABOVE the English one on some cards (script lines, then the English lines): a
  // search of the rows over the English block, up to a few lines.
  const above: BBox = { x: Math.max(0, eng.x - lineH * 0.5), y: Math.max(0, eng.y - lineH * 4.6), w: eng.w + lineH, h: Math.min(eng.y, lineH * 4.6) - lineH * 0.3 };
  const sides: BBox[] = [above,
    { x: 0, y: top, w: eng.x - lineH * 0.4, h: bottom - top },
    { x: eng.x + eng.w + lineH * 0.4, y: top, w: input.page.width - eng.x - eng.w - lineH * 0.4, h: bottom - top },
  ];
  // A QR code beside the address is not part of the search: each side stops where a code (found without decoding it) starts.
  const qrs = input.existing.filter((e) => e.category === 'qr').flatMap((e) => e.boxes);
  const out: Finding[] = [];
  for (let side of sides) {
    for (const q of qrs) {
      if (!(q.y < side.y + side.h && q.y + q.h > side.y)) continue;
      if (q.x >= side.x && q.x < side.x + side.w) side = { ...side, w: q.x - side.x - lineH * 0.3 };
      else if (q.x + q.w > side.x && q.x + q.w <= side.x + side.w && q.x < side.x) side = { ...side, w: side.x + side.w - (q.x + q.w) - lineH * 0.3, x: q.x + q.w + lineH * 0.3 };
    }
    if (side.w < lineH * 3) continue;
    // (above the English block, merged lines are fine: the whole stack is one block)
    let found = inkLines(ink, side, { minRowShare: config.vision.layout.minInkRowShare, minHeight: lineH * 0.45, maxHeight: lineH * (side === above ? 4.6 : 2.6), gap: lineH * 0.2 });
    if (side === above) {
      // Only the lines that follow on from the English block upwards (a short label such as the Hindi "Address" is skipped
      // over, not masked): nearest first, each close to the one below it.
      const chain: BBox[] = [];
      let prevTop = eng.y;
      for (const l of found.filter((b) => b.w >= eng.w * 0.2).sort((a, b) => b.y - a.y)) {
        if (prevTop - (l.y + l.h) > lineH * (chain.length ? 1.4 : 2.4)) break;
        chain.push(l);
        prevTop = l.y;
      }
      found = chain;
    }
    // A block, not a stray mark: two lines, or one line that is a good part of the English one's width.
    if (found.length < 2 && !(found.length === 1 && found[0].w > eng.w * 0.25)) continue;
    out.push({ category: 'address', bbox: unionBox(found), source: 'template', confidence: 0.55 });
  }
  return out;
}

/**
 * The boxes of the English address block among the address findings. OCR with English only also reads scraps of the
 * regional script as "words", so there may be small address findings far from the real one: the findings kept are the
 * biggest one and those that touch it.
 */
function mainAddress(groups: BBox[][]): BBox[] {
  const area = (g: BBox[]) => g.reduce((a, b) => a + b.w * b.h, 0);
  const sorted = groups.filter((g) => g.length).sort((a, b) => area(b) - area(a));
  if (!sorted.length) return [];
  const keep = [...sorted[0]];
  const hMed = median(keep.map((b) => b.h)) || 10;
  for (const g of sorted.slice(1)) {
    const u = unionBox(keep);
    const near = g.every((b) => b.x < u.x + u.w + hMed && b.x + b.w > u.x - hMed && b.y < u.y + u.h + hMed && b.y + b.h > u.y - hMed);
    if (near) keep.push(...g);
  }
  return keep;
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)] ?? 0;
}

/**
 * PAN: when OCR read no date of birth (a pale date on a blue card often is not read at all), the date is found by
 * position. The name and the father's name have been found; below the father's name come the "Date of Birth" label
 * and then the date, each a line of ink. The second ink line is the date. Needs both names, and no date found yet.
 */
export function panDateLine(input: LayoutInput): Finding[] {
  if (!input.enabled('dob')) return [];
  if (input.existing.some((e) => e.category === 'dob' && e.boxes.length)) return [];
  const names = input.existing.filter((e) => e.category === 'name').flatMap((e) => e.boxes).sort((a, b) => a.y - b.y);
  if (names.length < 2) return [];
  const father = names[names.length - 1];
  const h = Math.max(8, father.h);
  const top = father.y + father.h + h * 0.2;
  const bottom = Math.min(input.page.height, top + h * 5.5);
  const x0 = Math.max(0, father.x - h);
  const x1 = Math.min(input.page.width, father.x + Math.max(father.w * 0.6, h * 9));
  if (x1 - x0 < h * 3 || bottom - top < h * 2) return [];
  const lines = inkLines(input.ink, { x: x0, y: top, w: x1 - x0, h: bottom - top }, { minRowShare: config.vision.layout.minInkRowShare, minHeight: h * 0.4, maxHeight: h * 2.2, gap: h * 0.18 });
  // The label is the first ink line, the date the second. When a (re)reading cleared the label's ink as a confident
  // word, the one line left is the date if it sits well below the father's name (the label is right under it).
  if (lines.length === 1 && lines[0].y - (father.y + father.h) >= h * 1.7) return [{ category: 'dob', bbox: lines[0], source: 'template', confidence: 0.45 }];
  if (lines.length < 2) return [];
  const date = lines[1];
  return [{ category: 'dob', bbox: date, source: 'template', confidence: 0.5 }];
}

/**
 * The photo on a PAN card the face model did not find (an old, washed-out black-and-white picture): PAN cards print it
 * at the left, beside the column of name, father's name and date of birth, below the PAN and above the signature.
 * The box is the ink in that room (text OCR read and codes already cleared from `input.ink`). Only when the column is
 * known (a name or date found) and the room holds a solid block of ink of photo size; otherwise nothing.
 */
export function panPhotoBox(input: LayoutInput): Finding[] {
  const column = input.existing.filter((e) => e.category === 'name' || e.category === 'dob').flatMap((e) => e.boxes);
  if (!column.length) return [];
  const pan = input.existing.filter((e) => e.category === 'pan').flatMap((e) => e.boxes);
  const left = Math.min(...column.map((b) => b.x));
  const lineH = Math.max(8, Math.min(...column.map((b) => b.h)));
  const top = pan.length ? Math.max(...pan.map((b) => b.y + b.h)) : Math.max(0, Math.min(...column.map((b) => b.y)) - lineH * 3);
  const signature = input.words.filter((w) => /signature|हस्ताक्षर/i.test(w.text) && w.bbox.y > top && w.bbox.x < left);
  const bottom = signature.length ? Math.min(...signature.map((w) => w.bbox.y)) : Math.max(...column.map((b) => b.y + b.h));
  const room = { x: 0, y: top, w: left - lineH * 0.5, h: bottom - top };
  const short = Math.min(input.page.width, input.page.height);
  if (room.w < short * 0.15 || room.h < short * 0.2) return [];
  // rows and columns of the room that carry ink, ignoring thin lines (a card edge, a scan border)
  const ink = input.ink;
  const r = { x0: Math.max(0, Math.floor(room.x * ink.scale)), y0: Math.max(0, Math.floor(room.y * ink.scale)), x1: Math.min(ink.width, Math.ceil((room.x + room.w) * ink.scale)), y1: Math.min(ink.height, Math.ceil((room.y + room.h) * ink.scale)) };
  const cols = new Array(r.x1 - r.x0).fill(0);
  const rows = new Array(r.y1 - r.y0).fill(0);
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      if (!ink.data[y * ink.width + x]) continue;
      cols[x - r.x0]++;
      rows[y - r.y0]++;
    }
  }
  // a photo's ink runs across many rows and columns; a border or rule is a single thin line
  const span = (counts: number[], across: number) => {
    const min = Math.max(2, across * 0.06);
    let a = -1;
    let b = -1;
    counts.forEach((c, i) => {
      if (c >= min) {
        if (a < 0) a = i;
        b = i;
      }
    });
    return a < 0 ? null : [a, b];
  };
  const cx = span(cols, r.y1 - r.y0);
  const cy = span(rows, r.x1 - r.x0);
  if (!cx || !cy) return [];
  const box = { x: (r.x0 + cx[0]) / ink.scale, y: (r.y0 + cy[0]) / ink.scale, w: (cx[1] - cx[0] + 1) / ink.scale, h: (cy[1] - cy[0] + 1) / ink.scale };
  if (Math.min(box.w, box.h) < short * 0.12) return [];
  let filled = 0;
  for (let y = r.y0 + cy[0]; y <= r.y0 + cy[1]; y++) for (let x = r.x0 + cx[0]; x <= r.x0 + cx[1]; x++) filled += ink.data[y * ink.width + x];
  if (filled / ((cx[1] - cx[0] + 1) * (cy[1] - cy[0] + 1)) < 0.06) return [];
  const pad = lineH * 0.3;
  return [{ category: 'face', bbox: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), w: box.w + 2 * pad, h: box.h + 2 * pad }, source: 'vision', confidence: 0.55 }];
}
