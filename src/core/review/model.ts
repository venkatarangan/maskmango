// Review state (spec C2): every finding of every page with an on/off switch, plus the boxes the user
// draws. It knows nothing about canvases or the DOM, so it is easy to test. Every change is undoable.
import { config } from '../../config';
import type { BBox, CategoryId, Finding, FindingSource } from '../detect/types';

/** One thing that is (or can be) masked. */
export interface ReviewItem {
  id: number;
  finding: Finding;
  /** Masked in the output when true; shown as a dashed outline over the original pixels when false. */
  enabled: boolean;
  /** Written on the mask in the output, e.g. "[NAME]". */
  label?: string;
  /** The mask stops short so that the last digits of a long number stay readable (see keep.ts). */
  keepLast?: boolean;
}

export const isManual = (item: ReviewItem) => item.finding.source === 'manual';
export const isPicked = (item: ReviewItem) => item.finding.source === 'picked';
/** Masks the user made (drawn, or picked from the page text): they can be deleted, not only switched off. */
export const isUserAdded = (item: ReviewItem) => isManual(item) || isPicked(item);

/** Grouping key of the summary chips: a finding's category, or how the user made the mask. */
export type ChipKey = CategoryId | 'manual' | 'picked';
export const chipKey = (item: ReviewItem): ChipKey => (isManual(item) ? 'manual' : isPicked(item) ? 'picked' : item.finding.category);

export interface ChipCount {
  key: ChipKey;
  /** Items in this group, masked or not. */
  count: number;
  /** Items currently masked. */
  on: number;
}

type Snapshot = ReviewItem[][]; // per page; items are never mutated, only replaced

/** What one step did, seen going forward: an item was masked, shown, added or deleted. */
export type ChangeKind = 'masked' | 'shown' | 'added' | 'deleted' | 'labelled' | 'trimmed';
export interface Change {
  page: number;
  id: number;
  kind: ChangeKind;
  /** The item as it is after the step (for 'deleted': as it was before). */
  item: ReviewItem;
}
export interface LastChange {
  via: 'edit' | 'undo' | 'redo';
  changes: Change[];
}

/** The items that differ between two snapshots, described as the step from `from` to `to`. */
export function diffSnapshots(from: Snapshot, to: Snapshot): Change[] {
  const out: Change[] = [];
  const pages = Math.max(from.length, to.length);
  for (let page = 0; page < pages; page++) {
    const before = new Map((from[page] ?? []).map((i) => [i.id, i]));
    const after = new Map((to[page] ?? []).map((i) => [i.id, i]));
    for (const [id, item] of after) {
      const old = before.get(id);
      if (!old) out.push({ page, id, kind: 'added', item });
      else if (old.enabled !== item.enabled) out.push({ page, id, kind: item.enabled ? 'masked' : 'shown', item });
      else if (old.label !== item.label) out.push({ page, id, kind: 'labelled', item });
      else if (old.keepLast !== item.keepLast) out.push({ page, id, kind: 'trimmed', item });
    }
    for (const [id, item] of before) if (!after.has(id)) out.push({ page, id, kind: 'deleted', item });
  }
  return out;
}

const HISTORY_LIMIT = config.review.historyLimit;

export class ReviewModel {
  private pages: ReviewItem[][];
  private nextId = 1;
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private listeners = new Set<() => void>();
  /** Goes up by one on every change (including undo and redo). */
  version = 0;
  /** What the latest change did; set before subscribers are told. */
  lastChange: LastChange = { via: 'edit', changes: [] };

  constructor(
    /** Page sizes in raster pixels: hand-drawn boxes are kept inside them. */
    private readonly sizes: { width: number; height: number }[],
    findings: Finding[][],
  ) {
    this.pages = findings.map((list) => list.map((finding) => ({ id: this.nextId++, finding, enabled: true })));
  }

  get pageCount(): number {
    return this.pages.length;
  }

  items(page: number): readonly ReviewItem[] {
    return this.pages[page] ?? [];
  }

  all(): { page: number; item: ReviewItem }[] {
    return this.pages.flatMap((items, page) => items.map((item) => ({ page, item })));
  }

  find(page: number, id: number): ReviewItem | undefined {
    return this.pages[page]?.find((i) => i.id === id);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---- reading ----

  /** Items that are masked right now, across all pages. */
  get maskedCount(): number {
    return this.pages.reduce((n, items) => n + items.filter((i) => i.enabled).length, 0);
  }

  /** Items the user (or a category chip) switched off. */
  get shownCount(): number {
    return this.pages.reduce((n, items) => n + items.filter((i) => !i.enabled).length, 0);
  }

  get totalCount(): number {
    return this.pages.reduce((n, items) => n + items.length, 0);
  }

  chips(): ChipCount[] {
    const map = new Map<ChipKey, ChipCount>();
    for (const items of this.pages) {
      for (const item of items) {
        const key = chipKey(item);
        const c = map.get(key) ?? { key, count: 0, on: 0 };
        c.count++;
        if (item.enabled) c.on++;
        map.set(key, c);
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }

  // ---- history ----

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  private commit(next: Snapshot): void {
    this.lastChange = { via: 'edit', changes: diffSnapshots(this.pages, next) };
    this.past.push(this.pages);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.pages = next;
    this.changed();
  }

  private changed(): void {
    this.version++;
    for (const fn of [...this.listeners]) fn();
  }

  undo(): boolean {
    const prev = this.past.pop();
    if (!prev) return false;
    this.lastChange = { via: 'undo', changes: diffSnapshots(prev, this.pages) }; // the step being undone, going forward
    this.future.push(this.pages);
    this.pages = prev;
    this.changed();
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.lastChange = { via: 'redo', changes: diffSnapshots(this.pages, next) };
    this.past.push(this.pages);
    this.pages = next;
    this.changed();
    return true;
  }

  // ---- changes ----

  private withPage(page: number, items: ReviewItem[]): Snapshot {
    return this.pages.map((p, i) => (i === page ? items : p));
  }

  /** Masks the item when it is shown, shows it when it is masked. */
  toggleItem(page: number, id: number): boolean {
    const items = this.pages[page];
    if (!items?.some((i) => i.id === id)) return false;
    this.commit(this.withPage(page, items.map((i) => (i.id === id ? { ...i, enabled: !i.enabled } : i))));
    return true;
  }

  setItem(page: number, id: number, enabled: boolean): boolean {
    const item = this.find(page, id);
    if (!item || item.enabled === enabled) return false;
    return this.toggleItem(page, id);
  }

  /** Adds a hand-drawn mask; null when it is empty after clipping to the page. */
  addManual(page: number, bbox: BBox): ReviewItem | null {
    const size = this.sizes[page];
    if (!size) return null;
    const x0 = Math.max(0, Math.min(size.width, bbox.x));
    const y0 = Math.max(0, Math.min(size.height, bbox.y));
    const x1 = Math.max(0, Math.min(size.width, bbox.x + bbox.w));
    const y1 = Math.max(0, Math.min(size.height, bbox.y + bbox.h));
    if (x1 - x0 < 1 || y1 - y0 < 1) return null;
    const item: ReviewItem = { id: this.nextId++, enabled: true, finding: { category: 'custom', bbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, source: 'manual', confidence: 1 } };
    this.commit(this.withPage(page, [...this.pages[page], item]));
    return item;
  }

  /** A tap in the page-text view (see review/text.ts), as one undoable step. */
  applyPlan(page: number, plan: { enable: number[]; disable: number[]; remove: number[]; add: BBox[] }): boolean {
    const items = this.pages[page];
    if (!items || !(plan.enable.length + plan.disable.length + plan.remove.length + plan.add.length)) return false;
    const next = items
      .filter((i) => !(plan.remove.includes(i.id) && isUserAdded(i)))
      .map((i) => (plan.enable.includes(i.id) && !i.enabled ? { ...i, enabled: true } : plan.disable.includes(i.id) && i.enabled ? { ...i, enabled: false } : i));
    this.commit(this.withPage(page, [...next, ...plan.add.map((b) => this.picked(b))]));
    return true;
  }

  /** Masks places picked from the page text, on any number of pages, as one undoable step. */
  addPicked(byPage: { page: number; boxes: BBox[] }[]): number {
    const next = this.pages.map((p) => p);
    let n = 0;
    for (const { page, boxes } of byPage) {
      if (!next[page] || !boxes.length) continue;
      next[page] = [...next[page], ...boxes.map((b) => this.picked(b))];
      n += boxes.length;
    }
    if (n) this.commit(next);
    return n;
  }

  private picked(bbox: BBox): ReviewItem {
    return { id: this.nextId++, enabled: true, finding: { category: 'custom', bbox, source: 'picked', confidence: 1 } };
  }

  /** Writes (or with an empty text removes) the label of one mask. */
  setLabel(page: number, id: number, label: string): boolean {
    const text = label.trim().slice(0, config.redaction.labelMaxLength) || undefined;
    const item = this.find(page, id);
    if (!item || item.label === text) return false;
    this.commit(this.withPage(page, this.pages[page].map((i) => (i.id === id ? { ...i, label: text } : i))));
    return true;
  }

  setKeepLast(page: number, id: number, on: boolean): boolean {
    const item = this.find(page, id);
    if (!item || !!item.keepLast === on) return false;
    this.commit(this.withPage(page, this.pages[page].map((i) => (i.id === id ? { ...i, keepLast: on || undefined } : i))));
    return true;
  }

  /** How many other pages have no hand-drawn box where this one is. */
  pagesWithout(page: number, id: number): number {
    return this.copies(page, id).length;
  }

  /** Puts a hand-drawn box at the same place (in proportion to the page) on every page that lacks it, as one step. */
  copyToAll(page: number, id: number): number {
    const copies = this.copies(page, id);
    if (!copies.length) return 0;
    const from = this.find(page, id)!;
    const next = this.pages.map((p) => p);
    for (const c of copies) next[c.page] = [...next[c.page], { id: this.nextId++, enabled: true, label: from.label, finding: { ...from.finding, bbox: c.bbox } }];
    this.commit(next);
    return copies.length;
  }

  private copies(page: number, id: number): { page: number; bbox: BBox }[] {
    const item = this.find(page, id);
    const box = item?.finding.bbox;
    if (!item || !box || !isManual(item)) return [];
    const from = this.sizes[page];
    return this.sizes.flatMap((size, p) => {
      if (p === page) return [];
      const kx = size.width / from.width;
      const ky = size.height / from.height;
      const bbox = { x: box.x * kx, y: box.y * ky, w: box.w * kx, h: box.h * ky };
      const near = (b?: BBox) => !!b && Math.abs(b.x - bbox.x) + Math.abs(b.y - bbox.y) + Math.abs(b.w - bbox.w) + Math.abs(b.h - bbox.h) < 4;
      return this.pages[p].some((i) => i.enabled && isManual(i) && near(i.finding.bbox)) ? [] : [{ page: p, bbox }];
    });
  }

  /** Labels every mask that has none, or with `null` removes all labels; one undoable step. */
  labelAll(textFor: ((item: ReviewItem) => string) | null): boolean {
    let changed = false;
    const next = this.pages.map((items) =>
      items.map((i) => {
        const label = textFor ? (i.label ?? textFor(i)) : undefined;
        if (label === i.label) return i;
        changed = true;
        return { ...i, label };
      }),
    );
    if (changed) this.commit(next);
    return changed;
  }

  /** Deletes a hand-drawn mask. Findings from the detectors are switched off instead (see toggleItem). */
  removeManual(page: number, id: number): boolean {
    const items = this.pages[page];
    const item = items?.find((i) => i.id === id);
    if (!item || !isUserAdded(item)) return false;
    this.commit(this.withPage(page, items.filter((i) => i.id !== id)));
    return true;
  }

  /**
   * Switches a whole chip group on or off for this document: all on if any item is off, otherwise all
   * off. Settings are not touched.
   */
  toggleChip(key: ChipKey): boolean {
    const members = this.all().filter(({ item }) => chipKey(item) === key);
    if (!members.length) return false;
    const target = members.some(({ item }) => !item.enabled);
    this.commit(this.pages.map((items) => items.map((i) => (chipKey(i) === key && i.enabled !== target ? { ...i, enabled: target } : i))));
    return true;
  }

  /** Adds findings found by the double-check as masks. They start switched on. Returns their ids. */
  addFindings(page: number, findings: Finding[], source: FindingSource = 'verify'): number[] {
    if (!findings.length || !this.pages[page]) return [];
    const added: ReviewItem[] = findings.map((f) => ({ id: this.nextId++, enabled: true, finding: { ...f, source } }));
    this.commit(this.withPage(page, [...this.pages[page], ...added]));
    return added.map((i) => i.id);
  }

  /** Adds findings to several pages as one undoable step. */
  addFindingsMany(byPage: { page: number; findings: Finding[] }[], source: FindingSource = 'verify'): number {
    const next = this.pages.map((p) => p);
    let n = 0;
    for (const { page, findings } of byPage) {
      if (!next[page] || !findings.length) continue;
      next[page] = [...next[page], ...findings.map((f) => ({ id: this.nextId++, enabled: true, finding: { ...f, source } }))];
      n += findings.length;
    }
    if (n) this.commit(next);
    return n;
  }
}
