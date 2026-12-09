import { describe, expect, it } from 'vitest';
import { announceChange, describeStep, pageToShow } from '../../../src/core/review/describe';
import type { Change, LastChange, ReviewItem } from '../../../src/core/review/model';

const item = (id: number, category = 'name', source = 'label'): ReviewItem => ({ id, enabled: true, finding: { category, source, confidence: 1 } as ReviewItem['finding'] });
const ch = (page: number, id: number, kind: Change['kind'], category?: string, source?: string): Change => ({ page, id, kind, item: item(id, category, source) });
const label = (i: ReviewItem) => (i.finding.source === 'manual' ? 'Drawn box' : i.finding.category === 'name' ? 'Name' : 'Phone');

describe('describing review steps for screen readers', () => {
  it('names the action, the item and the page (pages counted from 1)', () => {
    expect(describeStep([ch(2, 1, 'masked')], label)).toBe('masked Name on page 3');
    expect(describeStep([ch(0, 1, 'shown', 'phone')], label)).toBe('showed Phone on page 1');
    expect(describeStep([ch(0, 1, 'added', 'custom', 'manual')], label)).toBe('added Drawn box on page 1');
  });
  it('summarises several items', () => {
    expect(describeStep([ch(1, 1, 'masked'), ch(1, 2, 'masked')], label)).toBe('masked 2 items on page 2');
    expect(describeStep([ch(0, 1, 'masked'), ch(3, 2, 'shown')], label)).toBe('2 changes on pages 1, 4');
  });
  it('announces Undo and Redo as the step that was undone or redone', () => {
    const undo: LastChange = { via: 'undo', changes: [ch(2, 1, 'masked')] };
    expect(announceChange(undo, label)).toBe('Undid: masked Name on page 3');
    expect(announceChange({ ...undo, via: 'redo' }, label)).toBe('Redid: masked Name on page 3');
  });
  it('announces direct edits in the present tense', () => {
    expect(announceChange({ via: 'edit', changes: [ch(0, 1, 'masked')] }, label)).toBe('Name is now masked on page 1');
    expect(announceChange({ via: 'edit', changes: [ch(0, 1, 'shown')] }, label)).toBe('Name is now shown, not masked on page 1');
    expect(announceChange({ via: 'edit', changes: [ch(0, 1, 'deleted', 'custom', 'manual')] }, label)).toBe('Drawn box deleted on page 1');
  });
  it('shows the step\'s page unless it already touched the current one', () => {
    expect(pageToShow([ch(2, 1, 'masked')], 0)).toBe(2);
    expect(pageToShow([ch(2, 1, 'masked'), ch(0, 2, 'masked')], 0)).toBe(0);
    expect(pageToShow([ch(4, 1, 'masked'), ch(2, 2, 'masked')], 0)).toBe(2);
    expect(pageToShow([], 1)).toBeNull();
  });
});
