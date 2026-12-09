# Changelog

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
