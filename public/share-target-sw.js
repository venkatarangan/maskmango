// Imported by the generated service worker (see vite.config.ts).
// Web Share Target: the installed app appears in the phone's Share sheet. The shared file is kept in a
// dedicated Cache under one fixed key just long enough for the page to read it (src/app/share.ts),
// which deletes it immediately. Nothing else is stored. Keep the two constants in sync with share.ts.
const SHARE_CACHE = 'maskmango-share-v1';
const SHARE_KEY = '/__shared-file__';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target/') return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const file = form.get('file');
        if (file instanceof File) {
          const cache = await caches.open(SHARE_CACHE);
          await cache.delete(SHARE_KEY);
          await cache.put(
            SHARE_KEY,
            new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) } }),
          );
          return Response.redirect('/?share=1', 303);
        }
      } catch {
        /* fall through to the plain home page */
      }
      return Response.redirect('/', 303);
    })(),
  );
});
