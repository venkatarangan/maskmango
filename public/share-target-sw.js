// Imported by the generated service worker (see vite.config.ts).
// Phase 0 stub for the Web Share Target declared in the manifest.
// TODO (Phase 1): read the shared file from event.request.formData(), hand it to the page
// (postMessage to the client, or a short-lived in-memory handoff; never persist user files), then redirect.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname === '/share-target/') {
    event.respondWith(Response.redirect('/', 303));
  }
});
