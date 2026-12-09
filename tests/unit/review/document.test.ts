// The output is always built for the state at the moment it is delivered: an edit made while a file is
// being written is never left out, and only one build runs at a time.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewDocument, SupersededError } from '../../../src/core/review/document';

const SIZE = { width: 1000, height: 800 };
const page = () => ({
  words: [],
  findings: [{ category: 'name' as const, bbox: { x: 10, y: 10, w: 100, h: 30 }, source: 'manual' as const, confidence: 1 }],
  source: { width: SIZE.width, height: SIZE.height, get: async () => { throw new Error('not used'); }, dispose: () => {} },
  widthPt: 0,
  heightPt: 0,
});

function makeDoc() {
  const doc = new ReviewDocument({ kind: 'image', mime: 'image/png', inputName: 'a.png', outputName: 'a-masked.png', style: { fill: '#000', noise: 'low', paddingRatio: 0.15, minPaddingPx: 3 }, pages: [page()] });
  // A stand-in for the real encoder: takes `ms` of fake time and labels its blob with the state it saw.
  const calls: { version: number; rects: unknown }[] = [];
  let running = 0;
  let maxRunning = 0;
  const gate = { ms: 20 };
  (doc as unknown as { build: (rects: unknown[], stale: () => boolean) => Promise<Blob> }).build = async (rects, stale) => {
    const version = doc.model.version;
    calls.push({ version, rects });
    running++;
    maxRunning = Math.max(maxRunning, running);
    try {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, gate.ms));
        if (stale()) throw new SupersededError();
      }
      return new Blob([JSON.stringify({ rects })], { type: 'application/json' });
    } finally {
      running--;
    }
  };
  return { doc, calls, gate, maxRunning: () => maxRunning };
}
const rectsOf = async (b: Blob) => (JSON.parse(await b.text()) as { rects: unknown[][] }).rects[0];

afterEach(() => vi.useRealTimers());

describe('ReviewDocument.buildOutput', () => {
  it('returns the file for the current state', async () => {
    const { doc } = makeDoc();
    const blob = await doc.buildOutput();
    expect(await rectsOf(blob)).toHaveLength(1);
    expect(doc.isCurrent(blob)).toBe(true);
    expect(doc.readyOutput()).toBe(blob);
  });
  it('an edit made while it is building is in the file that is delivered (and onRetry is told)', async () => {
    const { doc, calls } = makeDoc();
    const item = doc.model.items(0)[0];
    const retries = vi.fn();
    const p = doc.buildOutput(retries);
    await new Promise((r) => setTimeout(r, 30));
    doc.model.toggleItem(0, item.id); // the only mask is switched off mid-build
    const blob = await p;
    expect(retries).toHaveBeenCalled();
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(await rectsOf(blob)).toHaveLength(0); // never the pre-edit file
    expect(doc.isCurrent(blob)).toBe(true);
  });
  it('keeps following edits until the delivered file matches the state at that moment', async () => {
    const { doc } = makeDoc();
    const item = doc.model.items(0)[0];
    const p = doc.buildOutput();
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 30));
      doc.model.toggleItem(0, item.id);
    }
    const blob = await p;
    expect(doc.isCurrent(blob)).toBe(true);
    expect(await rectsOf(blob)).toHaveLength(doc.model.find(0, item.id)!.enabled ? 1 : 0);
  });
  it('runs one build at a time, and a superseded one stops early', async () => {
    const { doc, calls, maxRunning } = makeDoc();
    const item = doc.model.items(0)[0];
    const first = doc.prepare();
    await new Promise((r) => setTimeout(r, 30));
    doc.model.toggleItem(0, item.id);
    const second = doc.prepare();
    expect(await first).toBe(false); // overtaken: the background caller is told not to count it
    expect(await second).toBe(true);
    expect(maxRunning()).toBe(1);
    expect(calls).toHaveLength(2);
  });
  it('a build that is already current is reused, not repeated', async () => {
    const { doc, calls } = makeDoc();
    const [a, b] = await Promise.all([doc.buildOutput(), doc.buildOutput()]);
    expect(a).toBe(b);
    await doc.buildOutput();
    expect(calls).toHaveLength(1);
  });
  it('readyOutput is null once the state has moved on', async () => {
    const { doc } = makeDoc();
    await doc.buildOutput();
    doc.model.toggleItem(0, doc.model.items(0)[0].id);
    expect(doc.readyOutput()).toBeNull();
  });
});
