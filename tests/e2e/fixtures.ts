// Shared Playwright test with the privacy guard built in: every test that imports `test` from here
// fails if ANY request (page, worker or service worker) goes to an origin other than the app's own.
// Later phases that legitimately contact another host (the opt-in Qwen download) must say so
// explicitly with `test.use({ allowedOrigins: [...] })`, in that one test.
import { test as base, expect } from '@playwright/test';

const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'about:']);

export const test = base.extend<{ allowedOrigins: string[]; offOrigin: string[] }>({
  allowedOrigins: [[], { option: true }], // extra origins, on top of the app's own
  offOrigin: [
    async ({ context, baseURL, allowedOrigins }, use) => {
      const allowed = new Set([new URL(baseURL!).origin, ...allowedOrigins]);
      const offending: string[] = [];
      const isOffOrigin = (raw: string) => {
        const url = new URL(raw);
        return !LOCAL_SCHEMES.has(url.protocol) && !allowed.has(url.origin);
      };
      // Observe everything, service worker requests included...
      context.on('request', (request) => {
        if (isOffOrigin(request.url())) offending.push(request.url());
      });
      // ...and refuse page requests to other origins, so a leak cannot reach the network from a test.
      await context.route(
        (url) => isOffOrigin(url.href),
        (route) => route.abort('blockedbyclient'),
      );
      await use(offending);
      expect(offending, 'requests to origins other than the app').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
