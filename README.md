# MaskMango

Hide Aadhaar, PAN, passport numbers, phone numbers, names and addresses in photos and PDFs, right in your browser. Your files never leave your device: no upload, no sign-up, no ads, no tracking.

**Use it at https://mask.mangoidiots.com** (when deployed) · A [mangoidiots.com](https://mangoidiots.com) project, sibling of [PDFMango](https://pdf.mangoidiots.com) · MIT licence · Built with Claude

## Status: Phase 0 (scaffold)

The app shell, offline support, security policy, settings and test setup are in place. **Detection and redaction are not built yet**: dropping a file only shows its name, size and type. See [prompts/firstprompt.md](prompts/firstprompt.md) for the spec and the phase plan.

## Privacy model

- 100% in the browser. File content, extracted text and metadata are never sent anywhere.
- Every asset is served from the site itself (no CDN). A strict Content-Security-Policy meta tag allows scripts, connections, images and workers from the site only.
- No analytics, no cookies, no error-reporting service. Settings live in `localStorage`; files are never stored.
- Works offline after the first visit (service worker precache).
- A Playwright test fails the build if any request goes to another origin.
- Detection is best effort. Always review the result.

## Verify it yourself

1. Open https://mask.mangoidiots.com with your browser's developer tools open, on the **Network** tab. Every request is to `mask.mangoidiots.com`.
2. Look at the page source: the `Content-Security-Policy` meta tag in `<head>` limits where the page may load from or connect to.
3. Switch the Network tab to **Offline** (or turn off Wi-Fi) and reload: the app still works.
4. Read the code. It is all here, and `tests/e2e/fixtures.ts` is the guard that fails if any request leaves the site.

## Develop

Needs Node 22 or newer.

```sh
npm install
npm run dev          # dev server (relaxed CSP for hot reload)
npm run check        # svelte-check + TypeScript
npm test             # Vitest unit tests
npm run build        # production build into dist/ (strict CSP, service worker)
npx playwright install chromium   # once
npm run test:e2e     # Playwright, against `vite preview` of the build
npm run brand        # regenerate icons from public/brand/mangoidiots-logo.png
npm run icons        # regenerate src/app/icons.ts from Material Symbols
```

Defaults live in [src/config.ts](src/config.ts). The module layout is described in the spec (Part E2).

## Deploy

GitHub Pages, from `.github/workflows/deploy.yml`, on every push to `main`. `public/CNAME` points the site at `mask.mangoidiots.com`.

## Licence

[MIT](LICENSE). Third-party software is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Test data is synthetic only; never commit real documents.
