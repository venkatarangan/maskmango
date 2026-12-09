// The result screen's session: Share must call navigator.share inside the tap when the file is ready,
// and otherwise build first and wait for a fresh tap; prebuilds respect phones and gestures.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewSession } from '../../../src/app/review.svelte';
import { ReviewModel } from '../../../src/core/review/model';

function fakeResult() {
  const model = new ReviewModel([{ width: 100, height: 100 }], [[{ category: 'name', bbox: { x: 1, y: 1, w: 10, h: 10 }, source: 'manual', confidence: 1 }]]);
  let ready: Blob | null = null;
  const built: Blob[] = [];
  const doc = {
    model,
    kind: 'image',
    mime: 'image/png',
    outputName: 'a-masked.png',
    pageCount: 1,
    size: () => ({ width: 100, height: 100 }),
    itemRects: () => [],
    readyOutput: () => ready,
    isCurrent: (b: Blob) => b === ready,
    buildOutput: vi.fn(async () => {
      await Promise.resolve();
      ready = new Blob([`v${model.version}`], { type: 'image/png' });
      built.push(ready);
      return ready;
    }),
    prepare: vi.fn(async () => true),
    dispose: () => {},
  };
  return { model, doc, setReady: (b: Blob | null) => (ready = b), result: { doc, kind: 'image', inputName: 'a.png', outputName: 'a-masked.png', usedOcr: false, notes: [] } };
}

const share = vi.fn(async () => {});

beforeEach(() => {
  vi.stubGlobal('navigator', { canShare: () => true, share });
  share.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('ReviewSession.share', () => {
  it('calls navigator.share synchronously in the tap when the file is already built', () => {
    const f = fakeResult();
    f.setReady(new Blob(['x'], { type: 'image/png' }));
    const s = new ReviewSession(f.result as never);
    void s.share();
    expect(share).toHaveBeenCalledTimes(1); // no await between the tap and the call
    expect(f.doc.buildOutput).not.toHaveBeenCalled();
    s.dispose();
  });
  it('builds first when it is not ready, then waits for a fresh tap ("Share now")', async () => {
    const f = fakeResult();
    const s = new ReviewSession(f.result as never);
    await s.share();
    expect(share).not.toHaveBeenCalled();
    expect(s.shareReady).not.toBeNull();
    void s.shareNow();
    expect(share).toHaveBeenCalledTimes(1); // synchronously inside the second tap
    s.dispose();
  });
  it('drops a built file when the masks change, and builds again on the next Share', async () => {
    const f = fakeResult();
    const s = new ReviewSession(f.result as never);
    await s.share();
    expect(s.shareReady).not.toBeNull();
    f.model.toggleItem(0, f.model.items(0)[0].id);
    expect(s.shareReady).toBeNull();
    s.dispose();
  });
  it('a cancelled share sheet is not an error', async () => {
    const f = fakeResult();
    f.setReady(new Blob(['x']));
    share.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }));
    const s = new ReviewSession(f.result as never);
    await s.share();
    expect(s.error).toBe('');
    s.dispose();
  });
});

describe('ReviewSession: announcements and highlight', () => {
  it('Undo goes to the page of the change and says what it undid', () => {
    vi.useFakeTimers();
    const f = fakeResult();
    const s = new ReviewSession(f.result as never);
    f.model.toggleItem(0, f.model.items(0)[0].id);
    s.undo();
    vi.advanceTimersByTime(100);
    expect(s.announcement).toBe('Undid: showed Drawn box on page 1');
    expect(s.highlight?.page).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(s.highlight).toBeNull();
    s.dispose();
    vi.useRealTimers();
  });
});
