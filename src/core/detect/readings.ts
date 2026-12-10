// Detection over several readings of one page (see load/passes.ts): each reading is searched on its own, what
// one reading found about the kind of document or about the MRZ is told to the others, and the findings are put
// together in the page's word ids. A finding of another reading that masks the same place as one already there
// is dropped; of two that read the same text the one with the tighter box wins.
import type { Reading } from '../load/passes';
import { detect, type DetectOptions, type DetectResult } from './index';
import { normaliseText } from './normalise';
import { findingBoxes, tightWords } from './boxes';
import type { BBox, Finding, Word } from './types';
import { detectDocTypesAcross, type DocType } from './templates';
import { buildLines, lineView } from './text';
import type { MrzData } from './rules/mrz';

const area = (b: BBox) => b.w * b.h;
function inter(a: BBox, b: BBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
/** Share of `boxes`' area that lies on `others`. */
function coveredBy(boxes: BBox[], others: BBox[]): number {
  let total = 0;
  let hit = 0;
  for (const b of boxes) {
    total += area(b);
    hit += Math.min(area(b), others.reduce((n, o) => n + inter(b, o), 0));
  }
  return total > 0 ? hit / total : 0;
}

const textOf = (f: Finding, words: Map<number, Word>) =>
  (f.wordIds ?? [])
    .map((id) => words.get(id)?.text ?? '')
    .join('')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/**
 * For a reading made from a quarter-turned copy (its words carry `pageBox`), the map from its frame back to the page,
 * worked out from one of its words; null for an upright reading.
 */
export function turnBack(words: Word[]): ((b: BBox) => BBox) | null {
  const w = words.find((x) => x.pageBox && x.bbox.w > 0);
  if (!w || !w.pageBox) return null;
  const b = w.bbox;
  const p = w.pageBox;
  // turned a quarter one way the copy's y runs across the page (page x = y); the other way its x runs down it (page y = x)
  if (Math.abs(p.x - b.y) <= 1 && Math.abs(p.w - b.h) <= 1) {
    const height = p.y + b.x + b.w;
    return (q) => ({ x: q.y, y: height - (q.x + q.w), w: q.h, h: q.w });
  }
  if (Math.abs(p.y - b.x) <= 1 && Math.abs(p.h - b.w) <= 1) {
    const width = p.x + b.y + b.h;
    return (q) => ({ x: width - (q.y + q.h), y: q.x, w: q.h, h: q.w });
  }
  return null;
}

/** Detect over all readings. With one reading this is `detect` itself. */
export function detectReadings(readings: Reading[], pageWords: Word[], options: DetectOptions = {}): DetectResult {
  if (readings.length === 1 && readings[0].toPage.size === readings[0].words.length) {
    const only = detect(readings[0].words, options);
    return only;
  }
  // What any reading recognised is known to all: the kind of document and what the MRZ says.
  const first = readings.map((r) => detect(r.words, options));
  const mrz: MrzData[] = first.flatMap((r) => r.mrz);
  const pages = readings.map((r) => {
    const lines = buildLines(r.words.map((w) => ({ ...w, text: normaliseText(w.text) })));
    return { lines, views: lines.map((l) => lineView(l)) };
  });
  const docTypes = [...new Set<DocType>([...first.flatMap((r) => r.docTypes), ...detectDocTypesAcross(pages, { mrz: mrz.length > 0 })])];
  const second = readings.map((r, i) => (docTypes.length === first[i].docTypes.length && !mrz.length ? first[i] : detect(r.words, { ...options, docTypes: [...(options.docTypes ?? []), ...docTypes], mrz: [...(options.mrz ?? []), ...mrz.filter((d) => !first[i].mrz.includes(d))] })));

  const turned = readings.map((r) => turnBack(r.words));
  const byId = new Map(pageWords.map((w) => [w.id, w]));
  const kept: { f: Finding; boxes: BBox[]; text: string }[] = [];
  second.forEach((res, k) => {
    const own = new Map(readings[k].words.map((w) => [w.id, w]));
    for (const f of res.findings) {
      // Junk the reading made of a hologram or border is dropped here, while the words still have this reading's own lines.
      const ids = f.wordIds ? tightWords(f.wordIds.map((id) => own.get(id)).filter((w): w is Word => !!w)).map((w) => w.id) : undefined;
      let mapped: Finding = ids ? { ...f, wordIds: [...new Set(ids.map((id) => readings[k].toPage.get(id)).filter((id): id is number => id !== undefined))] } : f;
      // a box placed on a quarter-turned reading is in that reading's frame: turn it back onto the page
      if (!ids && f.bbox && turned[k]) mapped = { ...f, bbox: turned[k]!(f.bbox), sideways: true };
      if (mapped.wordIds && !mapped.wordIds.length) continue;
      // a name or address made only of words a reading could not read at all (confidence near 0) is a guess over
      // script or pattern it misread, not a value: another reading has the real one if there is one
      if ((mapped.category === 'name' || mapped.category === 'address') && f.wordIds?.length && f.wordIds.every((id) => (own.get(id)?.conf ?? 100) < 20)) continue;
      const boxes = findingBoxes(mapped, pageWords);
      const text = textOf(mapped, byId);
      const same = kept.findIndex((e) => e.f.category === mapped.category && e.text === text && text && coveredBy(boxes, e.boxes) > 0.3);
      if (same >= 0) {
        const total = (bs: BBox[]) => bs.reduce((n, b) => n + area(b), 0);
        if (total(boxes) < total(kept[same].boxes) * 0.8) kept[same] = { f: mapped, boxes, text };
        continue;
      }
      if (boxes.length && kept.some((e) => e.f.category === mapped.category && coveredBy(boxes, e.boxes) >= 0.8)) continue;
      kept.push({ f: mapped, boxes, text });
    }
  });
  return { findings: kept.map((e) => e.f).sort((a, b) => (a.wordIds?.[0] ?? Infinity) - (b.wordIds?.[0] ?? Infinity)), docTypes, mrz };
}
