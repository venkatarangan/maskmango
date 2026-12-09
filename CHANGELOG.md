# Changelog

## 0.3.0 (December 2026)

QR codes, faces and Indian languages (Phase 3), plus editing-safety fixes from the review of Phase 2.

- QR codes and barcodes (on by default): the browser's own reader when it supports every format we need, otherwise zxing-wasm (self-hosted, loaded on first use). Whole image, then overlapping tiles, then an enlarged copy. Only the position is used; what a code says is never decoded for display, stored or logged.
- Face photos (on by default): MediaPipe BlazeFace short-range (self-hosted runtime and model, loaded on first use, cached by the service worker, not precached). Whole image plus overlapping tiles, merged, with a rule that keeps false alarms off text-heavy pages. The mask adds room for hair and chin, or covers the photo frame when one is found. A fetch guard stops the library's usage reporting from ever leaving the browser.
- Signature (off by default, best effort): ink next to a "Signature" label, bounded to about three label heights by four label widths.
- Indian languages: Settings > Document languages adds Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia and Urdu with their download sizes. Files are self-hosted, fetched on demand and cached, never precached. A one-line hint appears when the browser is set to an Indian language; nothing downloads on its own. Digits in Indian scripts are read as 0-9 before the rules run. Label dictionaries in all eleven languages (native-speaker review welcome).
- Bilingual Aadhaar cards: the regional name line and the regional address block are masked by position and ink even with English-only OCR.
- Settings shows how QR reading and faces run on this browser (Built-in, Downloaded, Ready); the face option is hidden where WebAssembly SIMD is missing.
- Double-check also finds QR codes, barcodes and faces still readable in the output.
- Masks from the vision detectors are used as detected (no extra padding that scales with a large photo).
- Fixes from the Phase 2 review: the export is rebuilt only for the current masks; mouse hit slop and dragging from a mask; undo navigates to, highlights and announces an off-page change; the "Added N masks" message goes stale correctly; one prebuild at a time and a deferred prebuild on phones while editing; Share needs a fresh tap ("Share now"); two-finger pan and pinch in Edit mode; keyboard drawing and accessible names; steadier end-to-end tests (workers capped at four).
- Tests: synthetic Aadhaar front and back with a QR code, a card with PDF417 and Code128, a plain photo card, a Hindi form and a signature form (`npm run fixtures:vision`); public-domain photo (Mona Lisa) and open-licence Noto fonts for the fixtures, with sources and licences in `tests/fixtures`.

## 0.2.0 (December 2026)

Review and verify (Phase 2), plus fixes from the review of Phase 1.

- Edit mode: tap a mask to show what is under it (dashed outline) and again to mask it; drag to draw your own masks with mouse, touch or pen (small x to delete); category chips switch a whole category off or on for the file; undo and redo; zoom, fit and scroll; keyboard access (E, Tab, Space, Delete, Ctrl/Cmd+Z).
- The original pages are kept until Start over; the preview and the download are always rebuilt from them and your current masks. Download prepares the file from the current state.
- Double-check: opens the real output file again, reads it with a fresh OCR worker and different preprocessing (enlarged, black and white), runs all detectors, and for PDFs checks for text, annotations, attachments, document details and XMP. Residual findings come with a crop from the output and a "Mask these too" button; masks you switched off are reported as information, never as leaks. Settings: "Double-check automatically" runs it in the background.
- Detection fixes: names starting with initials or short words; addresses that contain a number mid-line or start with one; Aadhaar and card numbers with a stray serial, year, CVV or expiry next to them; dates of birth with spaces or two-digit years; "Account:" labels without "No"; UnionPay cards; MRZ lines with garbled filler characters; S/O lines that carry an address; weaker findings that cover extra words are no longer dropped.
- PDFs: text-layer word boxes are measured with the item's font and given room between words; values typed into form fields are read and masked; pictures placed on digital pages are OCRed; a bug in the order of successive transforms when locating pictures is fixed.
- The OCR worker is released on Start over and after the page has been hidden for a while; a shared file is removed from the cache even if reading it fails.

## 0.1.0 (December 2026)

Core (Phase 1): masking works for photos and PDFs.

- Open JPEG, PNG, WebP and PDF files; read PDF text layers with pdf.js, and run OCR (Tesseract.js, English) on photos and scanned pages. Password-protected PDFs ask for the password.
- Detection: Aadhaar and VID (Verhoeff), PAN, passport and MRZ (check digits), Voter ID, driving licence, GSTIN, IFSC, bank accounts, cards (Luhn), SSN, phone, email, date of birth, plus names and addresses through label proximity and templates for Aadhaar, PAN, passport and voter cards. OCR look-alike characters (O/0, I/1, S/5, B/8) are tolerated.
- Redaction with padded, noisy solid fills; output in the same format as the input. Images lose EXIF; PDFs are rebuilt as flattened pages with no text, metadata or attachments from the source.
- Progress messages with Cancel, a masked preview with a "Show original" switch and a per-category summary, Download and Share buttons.
- Web Share Target (share a file to the installed app), paste from the clipboard, and a camera button on touch devices.
- OCR and PDF engine files are served from the site itself, work under the strict Content-Security-Policy, and are cached for offline use.
- Synthetic test documents with JSON answer files (`npm run fixtures`); unit tests for validators, rules, labels, templates, redaction, export and loading; end-to-end tests for every fixture, including offline and share-target runs.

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
