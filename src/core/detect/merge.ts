// Combines findings from every detector: duplicates and overlaps within a category become one finding,
// and two token-level categories claiming the same words are settled by confidence and priority.
import type { CategoryId, Finding, FindingSource } from './types';

/** Categories whose findings cover a whole field (several words or lines); they may sit next to others. */
const CONTAINERS = new Set<CategoryId>([
  'name', 'address', 'nationality', 'placeOfBirth', 'age', 'sex', 'height', 'weight', 'bloodGroup', 'eyeColour',
  'identificationMarks', 'religion', 'caste', 'maritalStatus', 'occupation', 'issueExpiryDates', 'custom',
]);

/** Tie-break order when two token-level categories match the same words. */
const PRIORITY: CategoryId[] = ['aadhaar', 'pan', 'passport', 'ssn', 'voterId', 'drivingLicence', 'gstin', 'ifsc', 'card', 'bankAccount', 'phone', 'email', 'dob'];

const SOURCE_RANK: Record<FindingSource, number> = { rule: 5, template: 4, label: 3, vision: 2, ner: 2, 'gemini-nano': 2, qwen: 2, verify: 3, manual: 9, picked: 9 };

function overlaps(a: Set<number>, b: Set<number>): number {
  let n = 0;
  for (const id of a) if (b.has(id)) n++;
  return n;
}

export function mergeFindings(input: Finding[]): Finding[] {
  // 1. Same category with a shared word: union.
  const byCat = new Map<CategoryId, { ids: Set<number>; f: Finding }[]>();
  for (const f of input) {
    if (!f.wordIds?.length) {
      // Box findings (faces, QR codes, hand-drawn) pass through untouched.
      const list = byCat.get(f.category) ?? [];
      list.push({ ids: new Set(), f: { ...f } });
      byCat.set(f.category, list);
      continue;
    }
    const list = byCat.get(f.category) ?? [];
    byCat.set(f.category, list);
    const ids = new Set(f.wordIds);
    const hits = list.filter((e) => e.ids.size && overlaps(e.ids, ids) > 0);
    if (!hits.length) {
      list.push({ ids, f: { ...f, wordIds: [...ids] } });
      continue;
    }
    const target = hits[0];
    for (const h of hits.slice(1)) {
      for (const id of h.ids) target.ids.add(id);
      target.f.confidence = Math.max(target.f.confidence, h.f.confidence);
      target.f.field ??= h.f.field;
      list.splice(list.indexOf(h), 1);
    }
    for (const id of ids) target.ids.add(id);
    target.f.field ??= f.field; // a union with the machine-readable lines stays that
    if (f.confidence > target.f.confidence || (f.confidence === target.f.confidence && SOURCE_RANK[f.source] > SOURCE_RANK[target.f.source])) {
      target.f.confidence = f.confidence;
      target.f.source = f.source;
    }
  }
  let merged: { ids: Set<number>; f: Finding }[] = [...byCat.values()].flat();

  // 2. Token-level categories that claim (mostly) the same words: keep the stronger one.
  const token = merged.filter((e) => e.ids.size && !CONTAINERS.has(e.f.category));
  const dropped = new Set<(typeof merged)[number]>();
  for (let i = 0; i < token.length; i++) {
    for (let j = i + 1; j < token.length; j++) {
      const a = token[i];
      const b = token[j];
      if (a.f.category === b.f.category || dropped.has(a) || dropped.has(b)) continue;
      const shared = overlaps(a.ids, b.ids);
      if (!shared || shared < Math.min(a.ids.size, b.ids.size) * 0.5) continue;
      const rank = (e: (typeof merged)[number]) => e.f.confidence * 10 - PRIORITY.indexOf(e.f.category) * 0.001;
      const [winner, loser] = rank(a) >= rank(b) ? [a, b] : [b, a];
      // The weaker finding is redundant only when the stronger one covers all its words. If it also
      // covers words the winner does not, it stays, so those words are still masked (union of the two).
      if (overlaps(winner.ids, loser.ids) === loser.ids.size) dropped.add(loser);
    }
  }
  merged = merged.filter((e) => !dropped.has(e));

  return merged
    .map(({ ids, f }) => (ids.size ? { ...f, wordIds: [...ids].sort((x, y) => x - y) } : f))
    .sort((a, b) => (a.wordIds?.[0] ?? Infinity) - (b.wordIds?.[0] ?? Infinity));
}
