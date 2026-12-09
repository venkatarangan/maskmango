# MaskMango

Hide Aadhaar, PAN, passport numbers, phone numbers, names and addresses in photos and PDFs, right in your browser. Your files never leave your device: no upload, no sign-up, no ads, no tracking.

**Use it at https://mask.mangoidiots.com** (when deployed) · A [mangoidiots.com](https://mangoidiots.com) project, sibling of [PDFMango](https://pdf.mangoidiots.com) · MIT licence · Built with Claude

## Status: Phase 2 (review and verify)

Works today: open a photo (JPEG, PNG, WebP) or a PDF, find personal data, black it out, change what is masked, double-check the result and download it in the same format.

- **Reading text.** Digital PDFs are read from their text layer, including values typed into form fields; photos, scanned pages and pictures placed on digital pages go through OCR (Tesseract.js, English). Pages that mix both are handled per page. Password-protected PDFs ask for the password, which is never stored.
- **What it finds (rules, validators, label proximity, card templates).** Aadhaar (Verhoeff checked) and VID, PAN, passport numbers and MRZ lines, Voter ID (EPIC), driving licence, GSTIN, IFSC, bank account numbers (with a label), card numbers (Luhn), US SSN, phone numbers (India and international), email, date of birth (when labelled), and names and addresses next to labels or in the layout of an Aadhaar, PAN, passport or voter card. Optional categories (sex, religion, nationality and others) are off by default.
- **Redaction.** Solid fill with noise, drawn into the pixels. Output images are re-encoded, so EXIF and GPS are dropped. A PDF is rebuilt as one image per page with no text layer and no source metadata (the cost is that its text can no longer be selected).
- **Review (Edit mode).** The result opens already masked. Zoom and scroll the page, then turn on **Edit** (or press `E`): tap a mask to show what is under it (a dashed outline marks it) and tap again to mask it; drag on an empty part of the page to draw a mask of your own (mouse, touch or pen; it gets the same fill and noise, and a small x deletes it). Category chips under the summary switch a whole category off or on for this file only. Undo and redo (`Ctrl/Cmd+Z`, `Shift+Z`, or the buttons) cover every change. With the keyboard, Tab walks through the masks, Space toggles one and Delete removes a drawn one. The original pages are kept in memory until Start over, and the file you download is always built from them and your current masks.
- **Double-check.** Builds the actual output file, opens that file again, reads it with a separate OCR pass tuned for sensitivity (enlarged, black and white) and runs every detector on it. For a PDF it also confirms there is no text layer, annotations, attachments, document details or XMP. It reports personal info still readable in the output (with a crop taken from the output, never from the original), and text that shows through a mask. "Mask these too" adds them as masks. Things you chose to show are not counted as leaks (it says "You chose to show 2 items"). It never blocks Download. Settings has an "Auto-verify" switch (off by default) that runs it in the background after each file.
- **Limits.** 10 MB per file, 50 pages, 40 megapixels per page. Detection is best effort: low-quality photos, handwriting and unusual layouts can be missed, so always check the preview.
- **Phone extras.** Share a photo or PDF to MaskMango from the Share sheet (once installed), paste an image, or use "Take photo" on touch devices.

Not built yet: Hindi OCR and other scripts, QR codes and faces, on-device language models (Phases 3 and 4). See [prompts/firstprompt.md](prompts/firstprompt.md) for the spec and phase plan.

## Privacy model

- 100% in the browser. File content, extracted text and metadata are never sent anywhere.
- Every asset is served from the site itself (no CDN). A strict Content-Security-Policy meta tag allows scripts, connections, images and workers from the site only.
- No analytics, no cookies, no error-reporting service. Settings live in `localStorage`; files are never stored.
- Works offline after the first visit (service worker precache). The OCR engine (about 4 MB) is downloaded from the site itself when the browser is idle and then cached, so image masking works offline too.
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
npm run assets       # copy the OCR and PDF engine files from node_modules into public/ (runs before dev and build)
npm run fixtures     # regenerate the synthetic test documents in tests/fixtures (needs Chromium; Ghostscript for the password PDF)
```

Defaults live in [src/config.ts](src/config.ts). The module layout is described in the spec (Part E2).

## Deploy

GitHub Pages, from `.github/workflows/deploy.yml`, on every push to `main`. `public/CNAME` points the site at `mask.mangoidiots.com`.

## Licence

[MIT](LICENSE). Third-party software is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Test data is synthetic only; never commit real documents.
