# MaskMango

Hide Aadhaar, PAN, passport numbers, phone numbers, names and addresses in photos and PDFs, right in your browser. Your files never leave your device: no upload, no sign-up, no ads, no tracking.

**Use it at https://mask.mangoidiots.com** (when deployed) · A [mangoidiots.com](https://mangoidiots.com) project, sibling of [PDFMango](https://pdf.mangoidiots.com) · MIT licence · Built with Claude

## Status: Phase 3.5 (everyday photos: faces, number plates, small text)

Works today: open a photo (JPEG, PNG, WebP) or a PDF, find personal data, black it out, change what is masked, double-check the result and download it in the same format. Phase 3 added QR codes and barcodes, face photos, best-effort signatures and Indian-language documents. Phase 3.5 makes ordinary photos first-class: every visible face, vehicle number plates and phone numbers on signs.

- **Reading text.** Digital PDFs are read from their text layer, including values typed into form fields; photos, scanned pages and pictures placed on digital pages go through OCR (Tesseract.js, English). Pages that mix both are handled per page. Password-protected PDFs ask for the password, which is never stored.
- **What it finds (rules, validators, label proximity, card templates).** Aadhaar (Verhoeff checked) and VID, PAN, passport numbers and MRZ lines, Voter ID (EPIC), driving licence, GSTIN, IFSC, bank account numbers (with a label), card numbers (Luhn), US SSN, phone numbers (India and international), email, date of birth (when labelled), and names and addresses next to labels or in the layout of an Aadhaar, PAN, passport or voter card. Optional categories (sex, religion, nationality and others) are off by default.
- **Redaction.** Solid fill with noise, drawn into the pixels. Output images are re-encoded, so EXIF and GPS are dropped. A PDF is rebuilt as one image per page with no text layer and no source metadata (the cost is that its text can no longer be selected).
- **Review (Edit mode).** The result opens already masked. Zoom and scroll the page, then turn on **Edit** (or press `E`): tap a mask to show what is under it (a dashed outline marks it) and tap again to mask it; drag on an empty part of the page to draw a mask of your own (mouse, touch or pen; it gets the same fill and noise, and a small x deletes it). Category chips under the summary switch a whole category off or on for this file only. Undo and redo (`Ctrl/Cmd+Z`, `Shift+Z`, or the buttons) cover every change. With the keyboard, Tab walks through the masks, Space toggles one and Delete removes a drawn one. The original pages are kept in memory until Start over, and the file you download is always built from them and your current masks.
- **Double-check.** Builds the actual output file, opens that file again, reads it with a separate OCR pass tuned for sensitivity (enlarged, black and white) and runs every detector on it. For a PDF it also confirms there is no text layer, annotations, attachments, document details or XMP. It reports personal info still readable in the output (with a crop taken from the output, never from the original), and text that shows through a mask. "Mask these too" adds them as masks. Things you chose to show are not counted as leaks (it says "You chose to show 2 items"). It never blocks Download. Settings has an "Auto-verify" switch (off by default) that runs it in the background after each file.
- **QR codes and barcodes (on by default).** Found by the browser's own barcode reader when it handles every format we need (QR, Data Matrix, PDF417, Aztec, Code 128, Code 39, EAN/UPC), otherwise by a downloaded reader (zxing-wasm, about 1 MB, served from the site and cached on first use). The whole image is searched first, then overlapping tiles, then an enlarged copy, so small codes on big scans are found. The mask is the code's outline plus a quiet-zone margin. What a code says is never decoded for display, stored or logged: an Aadhaar Secure QR holds the whole record, and it is masked, not read. Settings shows whether QR reading is "Built-in" or "Downloaded".
- **Photo or document.** After the first OCR pass each picture is classified (how much of it is text, whether an ID template or labels were recognised, its size, colour and edges). ID cards and scans take the path above and nothing else changes. Photos and mixed pictures get a "Photo mode" note and the scene search below; the extra models are only downloaded for them.
- **Face photos (on by default).** YuNet (OpenCV Zoo, MIT) runs on your device through ONNX Runtime Web, in a Web Worker so the page stays responsive (Cancel stops it). It searches overlapping 640 px windows over an image pyramid (full size, half, quarter) so a face a few dozen pixels wide in a 12-megapixel photo is found, merges duplicates, checks the five landmarks form a face, and looks again at three sizes to throw out clothing patterns, painted lettering and wire tangles. Every visible face is masked, including people looking away. The mask adds room for hair and chin, or covers the whole photo frame when one is found (an ID card). The 14 MB runtime and a 0.2 MB model are downloaded the first time a photo or scanned page is processed, served from the site and cached. Browsers without WebAssembly SIMD do not get the option. Settings shows "Ready".
- **Vehicle number plates (on by default).** A small plate detector (D-FINE nano, Apache-2.0, 7 MB) searches photos, and a text rule reads Indian registrations from anything OCR can see (state, district, series, number such as `MH 12 AB 1234`, the Bharat series `22 BH 1234 AA`, OCR look-alikes repaired, "Vehicle No" and "Reg No" labels raise confidence). Two-line plates are found by the detector, not by the text rule.
- **Small text in photos.** PP-OCR (PaddleOCR, Apache-2.0) finds text lines at any angle, each is straightened, enlarged and contrast-normalised, and the PP-OCR recogniser reads it (a 14 MB download for the two models, photos only). The words feed the phone, email, ID-number and plate rules, so a phone number on a shop board is masked. Business names and addresses on signs are not masked. At most 150 regions per picture.
- **Signature (off by default, best effort).** Looks for ink to the right of or above a "Signature" label and masks it. Handwriting is hard: expect misses and the odd false mask.
- **Indian languages.** Settings > Document languages adds Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia and Urdu (English is always read), each with its download size (1.0 to 2.8 MB). The files are served from the site, are not part of the first download, are fetched when a document is first processed with the language chosen, then cached for offline use. Your choice is remembered. If your browser is set to an Indian language, the home page shows a one-line hint; nothing downloads until you choose. Digits in Indian scripts (and Arabic-Indic) are read as 0-9 before the rules run, and label dictionaries in all eleven languages (name, father or husband, address, date of birth, gender, mobile, signature) need native-speaker review. A bilingual Aadhaar card is masked even with English-only OCR: the regional name line and the regional address block are found by where the script is, not by reading it.
- **Double-check** also looks for QR codes, barcodes, faces and number plates in the output file, and reads small text in the output of a photo.
- **Limits.** 10 MB per file, 50 pages, 40 megapixels per page. Detection is best effort: low-quality photos, handwriting and unusual layouts can be missed, so always check the preview.
- **Phone extras.** Share a photo or PDF to MaskMango from the Share sheet (once installed), paste an image, or use "Take photo" on touch devices.

### Measured (Phase 3.5)

On three of the owner's street photos (12 and 24 megapixels, local only, not in this repository), Chrome on a desktop CPU, end to end including OCR and masking:

| | Phase 3 (BlazeFace) | Phase 3.5 |
| --- | --- | --- |
| Faces found | 2 in total | 7, 13 and 9 (all real, no false positives) |
| Number plate on a parked motorbike | not masked | masked |
| Phone numbers on a shop sign | not masked | both masked |
| Time per photo | 7 to 11 s | 30 s, 33 s and 43 s |

On the synthetic fixtures and on eight real ID samples YuNet finds every face BlazeFace found, plus faint "ghost" photos and cards BlazeFace missed.

Not built yet: on-device language models (Phase 4). See [prompts/firstprompt.md](prompts/firstprompt.md) for the spec and phase plan.

## Privacy model

- 100% in the browser. File content, extracted text and metadata are never sent anywhere.
- Every asset is served from the site itself (no CDN). A strict Content-Security-Policy meta tag allows scripts, connections, images and workers from the site only.
- No analytics, no cookies, no error-reporting service. Settings live in `localStorage`; files are never stored.
- Works offline after the first visit (service worker precache). The OCR engine (about 4 MB) is downloaded from the site itself when the browser is idle and then cached, so image masking works offline too.
- Optional engines (the QR reader, ONNX Runtime and the face, plate and small-text models, Indian-language OCR data) come from the site too, are not part of the first download, and are cached the first time they are used (see [vendor/models/README.md](vendor/models/README.md) for sources, licences and checksums). The Content-Security-Policy did not change for them.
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
npm run fixtures:scene   # regenerate the drawn street scene (faces, plate, sign) used by the photo tests
npm run test:local       # local-only: real photos and ID samples from test-samples/ (gitignored); needs a build first
npm run fixtures:vision  # regenerate the Phase 3 documents (QR, barcodes, photo, Hindi, signature); kept separate so the older ones stay byte-identical
```

Defaults live in [src/config.ts](src/config.ts). The module layout is described in the spec (Part E2).

## Deploy

GitHub Pages, from `.github/workflows/deploy.yml`, on every push to `main`. `public/CNAME` points the site at `mask.mangoidiots.com`.

## Licence

[MIT](LICENSE). Third-party software is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Test data is synthetic only; never commit real documents.
