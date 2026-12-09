import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeSharedFile } from '../../src/app/share';

function fakeCaches(match: () => Promise<Response | undefined>) {
  const deleted: string[] = [];
  const cache = { match: vi.fn(match), delete: vi.fn(async (key: string) => (deleted.push(key), true)) };
  const store = { open: vi.fn(async () => cache), delete: vi.fn(async (name: string) => (deleted.push(`cache:${name}`), true)) };
  return { cache, store, deleted };
}

function stubBrowser(url: string, store: unknown) {
  vi.stubGlobal('caches', store);
  vi.stubGlobal('location', { href: url, pathname: '/' });
  vi.stubGlobal('history', { replaceState: vi.fn() });
}

afterEach(() => vi.unstubAllGlobals());

describe('takeSharedFile', () => {
  it('returns the shared file and deletes the cache entry', async () => {
    const { store, deleted } = fakeCaches(async () => new Response(new Blob(['x'], { type: 'image/png' }), { headers: { 'x-file-name': 'a%20b.png', 'content-type': 'image/png' } }));
    stubBrowser('https://app.test/?share=1', store);
    const file = await takeSharedFile();
    expect(file?.name).toBe('a b.png');
    expect(deleted).toContain('/__shared-file__');
  });
  it('still deletes the entry when reading the cache throws', async () => {
    const { store, deleted, cache } = fakeCaches(async () => {
      throw new Error('boom');
    });
    stubBrowser('https://app.test/?share=1', store);
    expect(await takeSharedFile()).toBeNull();
    expect(cache.delete).toHaveBeenCalledWith('/__shared-file__');
    expect(deleted).toContain('cache:maskmango-share-v1');
  });
  it('clears a leftover entry when the page was opened without ?share', async () => {
    const { store, deleted } = fakeCaches(async () => undefined);
    stubBrowser('https://app.test/', store);
    expect(await takeSharedFile()).toBeNull();
    expect(deleted).toEqual(['cache:maskmango-share-v1']);
  });
});
