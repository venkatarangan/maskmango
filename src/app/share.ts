// Web Share Target hand-over. public/share-target-sw.js stores the shared file in its own Cache under
// one fixed key and redirects to "/?share=1"; we read it here and delete it at once. Nothing else
// ever persists a user file. (Keep the two constants in sync with the service worker script.)
const SHARE_CACHE = 'maskmango-share-v1';
const SHARE_KEY = '/__shared-file__';

export async function takeSharedFile(): Promise<File | null> {
  if (typeof caches === 'undefined') return null;
  const shared = new URL(location.href).searchParams.has('share');
  let cache: Cache | undefined;
  try {
    if (!shared) {
      await caches.delete(SHARE_CACHE); // a file left over from an interrupted share
      return null;
    }
    cache = await caches.open(SHARE_CACHE);
    const res = await cache.match(SHARE_KEY);
    history.replaceState(null, '', location.pathname);
    if (!res) return null;
    const blob = await res.blob();
    const name = decodeURIComponent(res.headers.get('x-file-name') ?? '') || 'shared-file';
    return new File([blob], name, { type: res.headers.get('content-type') ?? blob.type });
  } catch {
    return null;
  } finally {
    // Whatever happened above (even if the cache read threw), the shared file does not stay stored.
    await cache?.delete(SHARE_KEY).catch(() => {});
    if (shared) await caches.delete(SHARE_CACHE).catch(() => {});
  }
}
