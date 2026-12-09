import { describe, expect, it, vi } from 'vitest';
import { ReviewModel, chipKey, isManual } from '../../../src/core/review/model';
import type { Finding } from '../../../src/core/detect/types';

const f = (category: Finding['category'], wordIds: number[]): Finding => ({ category, wordIds, source: 'rule', confidence: 0.9 });
const SIZE = { width: 1000, height: 800 };

function model() {
  // page 0: name, phone, phone; page 1: email
  return new ReviewModel([SIZE, SIZE], [[f('name', [1, 2]), f('phone', [3]), f('phone', [4])], [f('email', [9])]]);
}

describe('ReviewModel: state', () => {
  it('starts with every finding masked, and counts them', () => {
    const m = model();
    expect(m.pageCount).toBe(2);
    expect(m.totalCount).toBe(4);
    expect(m.maskedCount).toBe(4);
    expect(m.shownCount).toBe(0);
    expect(m.items(0).map((i) => i.enabled)).toEqual([true, true, true]);
    expect(m.canUndo).toBe(false);
  });
  it('toggleItem switches one finding off and on, and bumps the version each time', () => {
    const m = model();
    const [a] = m.items(0);
    const v0 = m.version;
    expect(m.toggleItem(0, a.id)).toBe(true);
    expect(m.find(0, a.id)!.enabled).toBe(false);
    expect(m.maskedCount).toBe(3);
    expect(m.shownCount).toBe(1);
    expect(m.version).toBe(v0 + 1);
    m.toggleItem(0, a.id);
    expect(m.find(0, a.id)!.enabled).toBe(true);
    expect(m.version).toBe(v0 + 2);
    expect(m.toggleItem(0, 9999)).toBe(false);
  });
  it('never mutates an item in place (snapshots stay valid)', () => {
    const m = model();
    const before = m.items(0);
    m.toggleItem(0, before[0].id);
    expect(before[0].enabled).toBe(true);
  });
  it('notifies subscribers on every change, until they unsubscribe', () => {
    const m = model();
    const fn = vi.fn();
    const off = m.subscribe(fn);
    m.toggleItem(0, m.items(0)[0].id);
    m.undo();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    m.redo();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('ReviewModel: manual boxes', () => {
  it('adds a hand-drawn mask as a manual finding, clipped to the page', () => {
    const m = model();
    const item = m.addManual(0, { x: -20, y: 700, w: 100, h: 200 })!;
    expect(isManual(item)).toBe(true);
    expect(item.finding).toMatchObject({ source: 'manual', category: 'custom', confidence: 1 });
    expect(item.finding.bbox).toEqual({ x: 0, y: 700, w: 80, h: 100 });
    expect(m.items(0)).toHaveLength(4);
    expect(m.maskedCount).toBe(5);
  });
  it('refuses a box that is empty after clipping, or on a page that does not exist', () => {
    const m = model();
    expect(m.addManual(0, { x: 2000, y: 10, w: 50, h: 50 })).toBeNull();
    expect(m.addManual(0, { x: 10, y: 10, w: 0, h: 50 })).toBeNull();
    expect(m.addManual(7, { x: 10, y: 10, w: 50, h: 50 })).toBeNull();
    expect(m.canUndo).toBe(false);
  });
  it('removeManual deletes a drawn box but never a detected finding', () => {
    const m = model();
    const drawn = m.addManual(1, { x: 5, y: 5, w: 40, h: 40 })!;
    expect(m.removeManual(1, drawn.id)).toBe(true);
    expect(m.items(1)).toHaveLength(1);
    expect(m.removeManual(0, m.items(0)[0].id)).toBe(false);
    expect(m.items(0)).toHaveLength(3);
  });
  it('a drawn box can be switched off like any other', () => {
    const m = model();
    const drawn = m.addManual(0, { x: 5, y: 5, w: 40, h: 40 })!;
    m.toggleItem(0, drawn.id);
    expect(m.find(0, drawn.id)!.enabled).toBe(false);
    expect(m.shownCount).toBe(1);
  });
});

describe('ReviewModel: chips', () => {
  it('groups by category, with drawn boxes as "manual"', () => {
    const m = model();
    m.addManual(0, { x: 5, y: 5, w: 40, h: 40 });
    expect(m.chips().map((c) => [c.key, c.count, c.on])).toEqual([
      ['phone', 2, 2],
      ['name', 1, 1],
      ['manual', 1, 1],
      ['email', 1, 1],
    ]);
    expect(chipKey(m.items(0)[3])).toBe('manual');
  });
  it('toggleChip turns a whole category off across pages, then on; partly-off becomes all on', () => {
    const m = model();
    const phones = m.items(0).filter((i) => i.finding.category === 'phone');
    m.toggleChip('phone');
    expect(m.chips().find((c) => c.key === 'phone')).toMatchObject({ count: 2, on: 0 });
    m.toggleItem(0, phones[0].id); // one back on: the group is now mixed
    m.toggleChip('phone');
    expect(m.chips().find((c) => c.key === 'phone')).toMatchObject({ on: 2 });
    m.toggleChip('phone');
    expect(m.chips().find((c) => c.key === 'phone')!.on).toBe(0);
    expect(m.toggleChip('ssn')).toBe(false);
  });
  it('a chip toggle is one undo step', () => {
    const m = model();
    m.toggleChip('phone');
    m.undo();
    expect(m.maskedCount).toBe(4);
    expect(m.canUndo).toBe(false);
  });
});

describe('ReviewModel: undo and redo', () => {
  it('walks back and forward through toggles and drawn boxes', () => {
    const m = model();
    const a = m.items(0)[0];
    m.toggleItem(0, a.id);
    const drawn = m.addManual(0, { x: 5, y: 5, w: 40, h: 40 })!;
    m.removeManual(0, drawn.id);
    expect(m.undo()).toBe(true); // the delete
    expect(m.find(0, drawn.id)).toBeDefined();
    expect(m.undo()).toBe(true); // the add
    expect(m.find(0, drawn.id)).toBeUndefined();
    expect(m.undo()).toBe(true); // the toggle
    expect(m.find(0, a.id)!.enabled).toBe(true);
    expect(m.undo()).toBe(false);
    expect(m.redo()).toBe(true);
    expect(m.find(0, a.id)!.enabled).toBe(false);
    expect(m.canRedo).toBe(true);
    m.redo();
    m.redo();
    expect(m.canRedo).toBe(false);
    expect(m.find(0, drawn.id)).toBeUndefined();
  });
  it('a new change clears the redo stack', () => {
    const m = model();
    m.toggleItem(0, m.items(0)[0].id);
    m.undo();
    expect(m.canRedo).toBe(true);
    m.toggleItem(0, m.items(0)[1].id);
    expect(m.canRedo).toBe(false);
  });
  it('undo and redo also bump the version, so views redraw', () => {
    const m = model();
    m.toggleItem(0, m.items(0)[0].id);
    const v = m.version;
    m.undo();
    expect(m.version).toBe(v + 1);
    m.redo();
    expect(m.version).toBe(v + 2);
  });
});

describe('ReviewModel: what the last change did (for Undo and Redo to show where)', () => {
  it('describes a toggle, going forward, for an edit, its undo and its redo', () => {
    const m = model();
    const phone = m.items(0)[1];
    m.toggleItem(0, phone.id);
    expect(m.lastChange.via).toBe('edit');
    expect(m.lastChange.changes).toMatchObject([{ page: 0, id: phone.id, kind: 'shown' }]);
    m.undo();
    expect(m.lastChange.via).toBe('undo');
    expect(m.lastChange.changes).toMatchObject([{ page: 0, id: phone.id, kind: 'shown' }]); // the step that was undone
    m.redo();
    expect(m.lastChange.via).toBe('redo');
    expect(m.lastChange.changes).toMatchObject([{ page: 0, id: phone.id, kind: 'shown' }]);
  });
  it('knows which page a step happened on, and adds and deletes', () => {
    const m = model();
    const email = m.items(1)[0];
    m.toggleItem(1, email.id); // page 2
    m.undo();
    expect(m.lastChange.changes[0].page).toBe(1);
    const drawn = m.addManual(1, { x: 5, y: 5, w: 40, h: 40 })!;
    expect(m.lastChange.changes).toMatchObject([{ page: 1, id: drawn.id, kind: 'added' }]);
    m.removeManual(1, drawn.id);
    expect(m.lastChange.changes).toMatchObject([{ page: 1, id: drawn.id, kind: 'deleted' }]);
    expect(m.lastChange.changes[0].item.id).toBe(drawn.id); // the removed item is still described
    m.undo();
    expect(m.lastChange.changes).toMatchObject([{ kind: 'deleted' }]); // undoing the delete: the step was a delete
  });
  it('a chip toggle lists every item it switched', () => {
    const m = model();
    m.toggleChip('phone');
    expect(m.lastChange.changes.map((c) => c.kind)).toEqual(['shown', 'shown']);
  });
});

describe('ReviewModel: findings added by the double-check', () => {
  it('adds them switched on with source "verify", as one undoable step', () => {
    const m = model();
    const box = (x: number): Finding => ({ category: 'email', bbox: { x, y: 10, w: 50, h: 20 }, source: 'verify', confidence: 0.9 });
    expect(m.addFindingsMany([{ page: 0, findings: [box(1), box(100)] }, { page: 1, findings: [box(5)] }])).toBe(3);
    expect(m.totalCount).toBe(7);
    expect(m.all().filter(({ item }) => item.finding.source === 'verify')).toHaveLength(3);
    expect(m.chips().find((c) => c.key === 'email')).toMatchObject({ count: 4, on: 4 });
    m.undo();
    expect(m.totalCount).toBe(4);
  });
  it('does nothing for an empty list', () => {
    const m = model();
    expect(m.addFindingsMany([{ page: 0, findings: [] }])).toBe(0);
    expect(m.canUndo).toBe(false);
  });
});
