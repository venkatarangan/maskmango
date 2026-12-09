import type { BBox, Finding, Word } from './types';
import { unionBox } from './text';

/** One box per text line for a finding: the union of its words on that line. Box findings give their box. */
export function findingBoxes(finding: Finding, words: Word[]): BBox[] {
  if (finding.bbox && !finding.wordIds?.length) return [finding.bbox];
  const byId = new Map(words.map((w) => [w.id, w]));
  const byLine = new Map<number, BBox[]>();
  for (const id of finding.wordIds ?? []) {
    const w = byId.get(id);
    if (!w) continue;
    const list = byLine.get(w.line) ?? [];
    list.push(w.bbox);
    byLine.set(w.line, list);
  }
  const boxes = [...byLine.values()].map(unionBox);
  if (finding.bbox) boxes.push(finding.bbox);
  return boxes;
}
