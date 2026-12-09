# Changelog

## 0.0.1 (December 2026)

Scaffold (Phase 0). No detection or redaction yet.

- Svelte 5, Vite and TypeScript app shell in the look of PDFMango: header, home page with a drop zone, About page, footer, light and dark themes.
- The drop zone accepts JPEG, PNG, WebP and PDF up to 10 MB and shows the name, size and type, or says why a file is rejected. Nothing is processed yet.
- Settings drawer (what to hide, look, PDF resolution, double-check) that saves your changes in the browser's local storage, with Reset.
- Installable and offline after the first visit (service worker precaches the app shell). The Web Share Target is declared in the manifest; handling arrives in Phase 1.
- Strict Content-Security-Policy on the built pages: scripts, connections, images and workers from the site itself only.
- All defaults in `src/config.ts`.
- Tests: Vitest unit tests, and Playwright end-to-end tests that fail if any request goes to another origin.
- GitHub Actions: tests and Pages deployment.
