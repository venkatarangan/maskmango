// Plain-language descriptions of review steps, for the live region screen readers listen to.
import type { Change, ChangeKind, LastChange, ReviewItem } from './model';

export type Labeller = (item: ReviewItem) => string;

const VERB: Record<ChangeKind, string> = { masked: 'masked', shown: 'showed', added: 'added', deleted: 'deleted', labelled: 'labelled', trimmed: 'changed' };

const pagesOf = (changes: Change[]) => [...new Set(changes.map((c) => c.page))].sort((a, b) => a - b);

function where(changes: Change[]): string {
  const pages = pagesOf(changes);
  return pages.length === 1 ? ` on page ${pages[0] + 1}` : pages.length > 1 ? ` on pages ${pages.map((p) => p + 1).join(', ')}` : '';
}

/** "masked Name on page 3", "added Drawn box on page 1", "5 changes on page 2" (a step, going forward). */
export function describeStep(changes: Change[], label: Labeller): string {
  if (!changes.length) return 'no change';
  if (changes.length === 1) return `${VERB[changes[0].kind]} ${label(changes[0].item)}${where(changes)}`;
  const kinds = new Set(changes.map((c) => c.kind));
  const what = kinds.size === 1 ? `${VERB[[...kinds][0]]} ${changes.length} items` : `${changes.length} changes`;
  return `${what}${where(changes)}`;
}

/** What to announce after any change: "Undid: masked Name on page 3", "Name is now masked", ... */
export function announceChange(last: LastChange, label: Labeller): string {
  if (last.via === 'undo') return `Undid: ${describeStep(last.changes, label)}`;
  if (last.via === 'redo') return `Redid: ${describeStep(last.changes, label)}`;
  const { changes } = last;
  if (changes.length === 1) {
    const c = changes[0];
    const name = label(c.item);
    const page = where(changes);
    if (c.kind === 'masked') return `${name} is now masked${page}`;
    if (c.kind === 'shown') return `${name} is now shown, not masked${page}`;
    if (c.kind === 'added') return `${name} added${page}`;
    if (c.kind === 'trimmed') return `${name}: last digits ${c.item.keepLast ? 'shown' : 'masked'}${page}`;
    if (c.kind === 'labelled') return `${name}: label ${c.item.label ? 'changed' : 'removed'}${page}`;
    return `${name} deleted${page}`;
  }
  return describeStep(changes, label).replace(/^./, (ch) => ch.toUpperCase());
}

/** The page to show after Undo or Redo: stay when the step touched the current page, else go to its first page. */
export function pageToShow(changes: Change[], current: number): number | null {
  if (!changes.length) return null;
  return changes.some((c) => c.page === current) ? current : pagesOf(changes)[0];
}
