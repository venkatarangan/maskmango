# MaskMango developer notes

How MaskMango is put together, what it is built on, and how to change it. For what it does and how to use it, see the [README](README.md); for the original plan, [prompts/firstprompt.md](prompts/firstprompt.md); for what changed when, [CHANGELOG.md](CHANGELOG.md).

Everything runs in the browser. There is no backend: the site is static files on GitHub Pages.

## Pipeline

```mermaid
flowchart TD
  A[Load: image or PDF] --> B{Text source}
  B -->|digital PDF page| C[pdf.js text layer + form fields]
  C -->|annotations, leftover ink| D
  B -->|photo, scan, placed picture| D[Tesseract.js OCR]
  C --> E[Words with boxes]
  D --> E
  E --> F[Classify: document or photo]
  F --> G[Text detectors]
  G --> G1[Rules + validators<br/>Aadhaar, PAN, card, phone ...]
  G --> G2[Label proximity<br/>Name, Address, DOB ...]
  G --> G3[Card templates + MRZ<br/>Aadhaar, PAN, passport, voter]
  F --> H[Vision detectors]
  H --> H1[QR / barcode<br/>native reader or zxing-wasm,<br/>plus locator without decoding]
  H --> H2[Faces: YuNet]
  H --> H3[Plates: D-FINE nano]
  H --> H4[Scene text: PP-OCR det + rec<br/>photos only]
  H4 -->|words| G1
  G1 --> M[Merge findings]
  G2 --> M
  G3 --> M
  H1 --> M
  H2 --> M
  H3 --> M
  M --> R[Review and edit<br/>toggle, draw, categories, undo]
  R --> X[Redact: fill + noise drawn into the pixels,<br/>then optional labels]
  X --> O[Export: same format<br/>image re-encoded, PDF rebuilt as one image per page]
  O --> V[Double-check: open the output file again,<br/>second OCR pass, all detectors, structure checks]
```

In words, per file (`src/core/pipeline.ts`):

1. **Load** (`core/load`). Images are decoded to a canvas (EXIF orientation applied; anything above 40 megapixels is scaled down). PDFs are opened with pdf.js (password prompt when needed) and each page is rendered, one page at a time so memory stays bounded.
2. **Words.** A digital PDF page yields words from its text layer and from typed-in form fields. A photo, a scanned page, a page whose text layer is nearly empty (under 30 characters) or one covered by a large picture goes through Tesseract.js; a digital page with a placed picture (a pasted ID photo) is OCRed over the picture only. On digital pages, typed text boxes and stamps are OCRed over their rectangles, and `load/uncovered.ts` erases every word already readable from a copy of the page and OCRs whatever ink is left (text drawn as shapes, small pictures), from a sharper render. A page of plain text leaves nothing, so it costs no OCR; ruled tables can cost one short pass. Small pictures are read more than once (original, 2x, contrast-enhanced) and the readings are combined; English is read first, then English plus the chosen extra languages.
3. **Classify** (`detect/classify.ts`). A cheap score from how much of the picture is text, recognised card templates and labels, size, colour and edge statistics decides `document`, `photo` or `mixed`. Only photos and mixed pictures pay for the scene search below.
4. **Text detectors** (`detect/index.ts`), all over the same words: *rules* (regex plus validators such as Verhoeff, Luhn, MRZ check digits, GSTIN, libphonenumber), *labels* (a dictionary of field labels in English and eleven Indian languages; the value next to a label is masked), *templates* (card layouts for Aadhaar front and back, PAN, passport, voter ID, recognised by header words or by structure) and *MRZ* (passport machine-readable lines, whose values are also looked for elsewhere on the page). On a recognised document the rules prefer recall.
5. **Vision detectors** (`detect/vision`, `detect/scene`), each optional and lazy: QR codes and barcodes (the browser's `BarcodeDetector` if it reads every needed format, otherwise zxing-wasm, with a locator that finds codes by finder patterns and bar texture when decoding fails; only the position is used, content is never decoded), faces (YuNet over an image pyramid with a re-look that discards false alarms), number plates (a D-FINE nano detector), signatures (off by default, ink near a label), and on photos, small text (PP-OCR detector and recogniser) whose words go back through the phone, email, ID-number and plate rules only. One failing detector never stops the others; the result page says what could not be searched.
6. **Merge** (`detect/merge.ts`). Duplicates and overlaps become one finding per category; two categories claiming the same words are settled by priority and source rank.
7. **Review** (`core/review`, `app/review.svelte.ts`). The page rasters are kept (`PageKeeper`) and every finding has an on/off switch; everything is undoable. The screen shows the original under masks; the output is always rebuilt from the original pixels and the current masks. The user adds masks in two ways: drawn boxes (source `manual`, which can be copied to the same spot on every page) and words picked from what was read (source `picked`), by tapping them on the page or in the Page text view (`review/text.ts`, `app/TextPanel.svelte`): a word, a line, everything between two words, or search matches. After a press or a drawn box, one offer (`app/Offer.svelte`) applies the same elsewhere; it matches whole words only, while the find box also matches inside words. A mask may carry a label. "Keep last 4" (`review/keep.ts`, number types only, never dates) shortens the rect in `review/rects.ts`, so preview, output and Double-check agree.
8. **Redact** (`core/redact`). Each box grows by padding (15 percent of line height, at least 3 px), is filled solid and covered with random noise (`crypto.getRandomValues`), so the pixels underneath are destroyed, not hidden. Labels (`redact/labels.ts`) are drawn on top as pixels.
9. **Export** (`core/export`). Images are re-encoded in their own format (EXIF and GPS gone). A PDF is built from scratch with pdf-lib: one JPEG per page at the page's size, no text layer, annotations, attachments, document info or XMP; the only metadata is `Producer`/`Creator` = MaskMango. The download name is `masked-<random>` unless the visitor keeps the original one. The file is built in the background after each edit, so Download is instant.
10. **Double-check** (`core/verify`). Opens the actual output file again, reads it with a separate OCR worker tuned for sensitivity (enlarged, black and white), runs all detectors including QR, faces, plates and small text, checks for text showing through a mask and (PDF) for any text layer, annotation, attachment, info or XMP. Our own labels read back from the output are ignored, as are the digits the user chose to keep visible. Findings come with a crop from the output; "Mask these too" adds them as masks. It never blocks Download.

## Module map

```
index.html, about/, privacy/   static pages (Vite multi-page build); version in the footer from package.json
public/                        CNAME, brand, icons, share-target-sw.js; ocr/, pdfjs/, vision/ are generated (git-ignored)
vendor/models/                 the ONNX models, their licences, sources and sha256 (README.md)
scripts/                       copy-assets, fixtures generators, brand/icons, screenshots
src/
  main.ts, App.svelte          mounts the app; home screen, paste, share-target hand-over
  config.ts                    every tunable default in one place
  app/                         Svelte UI and state
    DropZone, Working, Result, Viewer (canvas + mask overlay), TextPanel, Offer, VerifyPanel, SettingsDrawer, PasswordDialog
    job.svelte.ts              one file's job: progress, cancel, result
    review.svelte.ts           the review session (zoom, edit mode, download/share, double-check)
    settings(.svelte).ts       visitor overrides, stored in localStorage
    share.ts                   Web Share Target hand-over
  core/
    pipeline.ts                load -> words -> detect for one file
    load/                      image.ts, pdf.ts (pdf.js), uncovered.ts, geometry, dpi, multi-reading passes
    ocr/                       Tesseract.js worker management, languages, enhancement, binarising
    detect/                    (see below)
    redact/                    fill + noise, labels
    review/                    mask model, page text, keep-last-4, hit testing, undo history, page keeper, ReviewDocument
    export/                    image + PDF builders, file names
    verify/                    Double-check and the coverage check
    capabilities.ts            what this browser can do (WebAssembly SIMD, BarcodeDetector ...)
  styles/                      base.css (shared), app.css, about.css
tests/
  unit/                        Vitest, by module
  e2e/                         Playwright against the production build
  e2e-local/                   local-only run on real samples (not in CI)
  fixtures/                    synthetic documents with JSON sidecars
```

`src/core/detect/`:

```
index.ts            detect(): rules + labels + templates -> merge
rules/              one file per ID type (aadhaar, pan, passport, mrz, ssn, epic, drivingLicence, gstin, ifsc,
                    card, bankAccount, phone, email, dob, vehiclePlate); index.ts lists them
validators/         verhoeff, luhn, gstin, mrz-check
labels/             dictionary.ts (English + Hindi), regional.ts (ten more languages), engine.ts (proximity)
templates/          card layouts and document-type recognition
classify.ts         document / photo / mixed
merge.ts, boxes.ts  combining findings, turning findings into boxes
vision/             barcode.ts, codeLocate.ts, faces.ts, frame.ts, layout.ts (bilingual cards), ink.ts (signature), snap.ts
scene/              the ONNX engine: yunet, plates, textdet, textrec, tiles; scene.worker.ts, client.ts
llm/                placeholder for the on-device language-model layers (not built)
```

## Frameworks, libraries and models

Licences are MIT-compatible; there is no AGPL code. Full list with attributions: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Model sources, revisions and checksums: [vendor/models/README.md](vendor/models/README.md).

| What | Version | Licence | Size / where | Used for |
| --- | --- | --- | --- | --- |
| Svelte | 5.57 | MIT | in the JS bundle | UI (runes) |
| Vite | 8.4 | MIT | build only | build, dev server, multi-page (`index`, `about`, `privacy`) |
| vite-plugin-pwa + Workbox | 1.3 / 7.4 | MIT | precache 7.7 MB (68 files) | service worker, offline, runtime caches |
| Comlink | not used | | | workers talk over plain `postMessage` (`detect/scene/client.ts`) |
| pdf.js (`pdfjs-dist`) | 6.5 | Apache-2.0 | worker bundled; decoders, fonts, CMaps in `public/pdfjs` | reading and rendering PDFs |
| pdf-lib | 1.17 | MIT | in the JS bundle | building the masked PDF |
| Tesseract.js + core | 7.0 | Apache-2.0 | worker 0.1 MB; WebAssembly core 3.9 MB (three builds, only the one for the browser is fetched) | OCR |
| Tesseract data (`@tesseract.js-data/*`, "best", integer) | 1.0 | Apache-2.0 | English 2.9 MB (precached); 11 Indian languages 1.0 to 2.8 MB each, on demand | OCR languages |
| ONNX Runtime Web | 1.31 (dev build) | MIT | WebAssembly 14.3 MB, single-threaded, no proxy worker; on demand | running the photo models |
| YuNet (`face_detection_yunet_2026may`, OpenCV Zoo) | | MIT | 0.23 MB | faces |
| License plate detector (`tinylens/license-plate-detector-small`, D-FINE nano, int8) | | Apache-2.0 | 7.1 MB | number plates |
| PP-OCRv4 detector (DBNet) + PP-OCRv3 English recogniser, via RapidOCR | | Apache-2.0 | 4.7 MB + 9.0 MB (+ 190 B dictionary) | small text in photos |
| zxing-wasm (reader build; zxing-cpp) | 3.1 | MIT / Apache-2.0 | 0.95 MB; on demand | QR and barcodes where the browser cannot |
| libphonenumber-js | 1.13 | MIT | in the JS bundle | phone number validation |
| wasm-feature-detect | 1.10 | Apache-2.0 | in the JS bundle | picking the right OCR core |
| Material Symbols | | Apache-2.0 | a few inlined SVG paths | icons |

Two choices worth knowing: faces use YuNet rather than MediaPipe BlazeFace (it finds small and turned faces BlazeFace missed, and removed a 15 MB runtime), and plates use an Apache-2.0 D-FINE model rather than the popular YOLO plate detectors, which are AGPL or GPL (details in the models README).

## Privacy architecture

The promise is "nothing leaves the device", and it is enforced, not just intended.

- **Everything is self-hosted.** `scripts/copy-assets.mjs` copies the OCR engine and data, the pdf.js extras, the zxing reader, the ONNX Runtime and the models from `node_modules/` and `vendor/models/` into `public/` (git-ignored) before `dev` and `build`. No CDN, no web fonts.
- **Content-Security-Policy.** `vite.config.ts` injects a `<meta>` CSP into the built pages (GitHub Pages cannot set headers; the dev server is exempt because hot reload needs inline scripts): `default-src 'self'; connect-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'`. No third-party host is allowed.
- **Precache versus lazy caching** (`vite.config.ts`, `workbox`). Precached (first visit, 7.7 MB): the app shell and pages, the PDF worker, the Tesseract worker and English data, the pdf.js standard fonts. Cached on first use, never precached (`runtimeCaching`, `CacheFirst`): the OCR cores (`maskmango-engine-v1`), CJK CMaps, and everything under `/vision/` plus non-English language data (`maskmango-optional-v1`). A visitor who never opens a photo never downloads the 14 MB runtime. The idle-time `warmOcrCache()` fetches the one OCR core the browser needs so image masking works offline too.
- **No storage of files.** Settings are in `localStorage` (`maskmango.settings.v1`, differences from defaults only). Pages are held in memory until Start over. The Web Share Target service worker (`public/share-target-sw.js`) parks a shared file in its own cache for one hand-over; `app/share.ts` deletes it at once, and any leftover on the next visit.
- **Egress-guard tests.** `tests/e2e/fixtures.ts` extends Playwright's `test` with an automatic fixture: any request to another origin (page, worker or service worker) is recorded, blocked and fails the test. Every e2e spec imports `test` from there, and a canary test (`egress-guard.spec.ts`, `test.fail()`) goes red if the guard ever stops noticing. A test that must contact another host has to say so with `test.use({ allowedOrigins: [...] })`. Another test checks the CSP is present, strict and never violated.
- **Not built yet:** the optional on-device AI layers in the spec (NER, Gemini Nano, a Qwen model on WebGPU). `config.layers` holds placeholders and `src/core/detect/llm/` is an empty stub. The Qwen weights are too big for GitHub Pages and would come from Hugging Face, only after an explicit opt-in; that needs a CSP change and a test allow-list entry, and the privacy policy says so.

## Configuration

`src/config.ts` is the single place for defaults; Settings stores only the visitor's differences (`src/app/settings.ts`), so changing a default reaches everyone who has not touched that setting. Highlights:

| Setting | Default |
| --- | --- |
| Limits | 10 MB per file, 50 pages, 40 megapixels per page raster |
| Formats | JPEG, PNG, WebP, PDF; output in the same format, named `masked-<random>` (or the original name plus `-masked` when "Random file name" is off) |
| OCR | English always; the 11 optional Indian languages from Settings |
| Mask | fill `#1c1c1c` (or black), noise Medium (grey +/- 24), padding 15 percent of line height (min 3 px) |
| PDF resolution | the page's own image DPI clamped to 100 to 300, 150 for digital pages; Small 100 / Medium 150 / Large 300; each page stored as a JPEG at quality 0.85 |
| Categories on | Aadhaar, PAN, passport and MRZ, SSN, voter ID, driving licence, GSTIN, IFSC, bank account, card, phone, email, date of birth, names, addresses, QR codes and barcodes, faces, vehicle plates |
| Categories off | nationality, place of birth, age, sex, height, weight, blood group, eye colour, identification marks, religion, caste, marital status, occupation, issue and expiry dates, signature (best effort), custom |
| Double-check | on demand; "Auto-verify" in Settings is off |
| Vision | tile sizes, thresholds and mask growth for barcodes, faces, plates and scene text are under `vision.scene` and `vision.barcode` |

## Adding a detector

**A new ID format (rule).**

1. Add the category to `config.categories` in `src/config.ts` (`id`, label, `defaultOn`). `CategoryId` is derived from it, so Settings picks it up; add a short name for the result chips in `src/app/format.ts` (`CHIP_LABELS`).
2. Create `src/core/detect/rules/<name>.ts` exporting a `Rule`: an `id`, the `views` it wants (`'line'`: the line's words joined by spaces; `'digits'`: runs of number-like words glued together) and `find(text, view, ctx)` returning `{ category, start, end, confidence }` hits. Use `each()` for regex iteration, `fixByShape()` for OCR look-alikes, `ctx.hint(kind, start)` to ask whether a matching label sits before the value, and `ctx.docTypes` to loosen up on a recognised document. Put checksums in `validators/`.
3. Register it in `rules/index.ts`. If the category needs a tie-break against its neighbours, add it to `PRIORITY` in `merge.ts`.
4. A label that should boost confidence goes in `labels/dictionary.ts` (a `LabelDef` with `kind: 'hint'` and a `HintKind`); a label whose value should simply be masked is a `kind: 'value'`, `'name'` or `'address'` def. Regional-language labels go in `labels/regional.ts`.
5. Add unit tests with invented values (`tests/unit/detect/rules.test.ts` shows the pattern) and, if it is visible in a document, a synthetic fixture (below).

**A new card layout.** Add a `Template` to `templates/index.ts`: how the document is recognised (header words, loosely matched, or structure) and where the fields sit relative to labels. Add its `DocType` to the coverage check in `core/verify/coverage.ts` if some fields must always be masked.

**A new vision detector.** Add a module under `detect/vision/` (or a model under `detect/scene/` plus its file in `vendor/models/` and `scripts/copy-assets.mjs`), call it from `detectVision()` behind its category switch, make it fail soft (return a `problem` rather than throw) and, if it ships a model, add its row to `vendor/models/README.md` and THIRD_PARTY_NOTICES.md. Lazy files under `/vision/` are cached on first use automatically.

## Testing

```sh
npm run check            # svelte-check + TypeScript
npm test                 # Vitest unit tests (tests/unit)
npm run build            # then:
npm run test:e2e         # Playwright against `vite preview` of the build (npx playwright install chromium once)
```

- **Unit tests** cover each module on invented strings, words and synthetic documents: rules, validators, labels, templates, merge, review model and undo, export, load, settings, scene geometry, plate and text decoding.
- **End-to-end tests** (`tests/e2e`, desktop Chrome plus a Pixel 7 profile for `@phone` tests) run the real app on the synthetic documents in `tests/fixtures`: each fixture has a JSON sidecar listing where the fake personal data (`pii`) and the text that must stay readable (`keep`) are, and the tests measure the downloaded file at those boxes. They also check the PDF output has no text, metadata, annotations or attachments, edit-mode behaviour, keyboard use, the CSP and the egress guard. At most four run at once, because each one runs OCR.
- **Synthetic fixtures** come from `npm run fixtures` (IDs, payslip, password PDF), `fixtures:vision` (QR and barcode cards, photo card, Hindi form, signature form) and `fixtures:scene` (a drawn street scene). Every name and number is invented with valid checksums, every document is marked SPECIMEN, and the only face is the public-domain Mona Lisa. They are committed, so tests do not depend on the machine's fonts. Never add real documents.
- **Local real-sample test** (`npm run test:local`, after a build; not run in CI). Put your own photos and IDs in `test-samples/`, which is git-ignored and must never be committed or uploaded, next to an `expected.json`. The spec (`tests/e2e-local/real-samples.spec.ts`) skips itself when the folder is missing, contains no personal data, and writes masked outputs to `~/tempu/maskmango/samples-out/`, outside the repository. Format of `expected.json` (the values below are made up):

  ```json
  {
    "street-1.jpg": {
      "output": "street-1",
      "kind": "photo",
      "maxSeconds": 120,
      "mustMask": [
        { "category": "face", "box": [410, 220, 90, 110], "what": "person on the left" },
        { "category": "vehicle_plate", "box": [1200, 800, 160, 50], "what": "parked car" }
      ],
      "mustStayVisible": [{ "box": [0, 0, 300, 60], "what": "sky, must be untouched" }],
      "pendingMask": [{ "category": "phone", "box": [820, 300, 140, 30], "what": "known miss, not asserted yet" }],
      "pendingStayVisible": []
    },
    "id-card-1.png": { "output": "id-1", "kind": "document", "mustMask": [ { "category": "aadhaar", "box": [120, 340, 360, 48] } ] }
  }
  ```

  Boxes are `[x, y, width, height]` in the sample's own pixels after EXIF rotation (what the app shows). Each `mustMask` box must come out at least 85 percent dark; each `mustStayVisible` box must stay within a small difference of the original; `pending*` entries are measured and logged (and flagged when they start passing) but not asserted, so known gaps can be tracked until fixed. `kind` picks the output folder (`photo` default, `document`); `maxSeconds` bounds the run (default 240).
- **Local perturbation test** (`npm run test:local:perturb`, after a build; local only, not in CI). The same `test-samples/` ID documents, each also turned by 3 degrees either way, recompressed as JPEG at quality 60, shrunk to 0.7x, enlarged to 1.5x, cropped by 5%, dimmed (low contrast) and slanted (perspective). The variants are made in the browser and held in memory (nothing derived from the samples is written into the repository; the masked outputs go to `~/tempu/maskmango/perturb-out/`). It prints the share of expected regions masked per variant type and fails when a type drops under a guard set just under the current result. Skips itself when `test-samples/` is missing. The synthetic false-positive pages (`npm run fixtures:misfires`, checked by `tests/e2e/misfires.spec.ts`) are the CI counterpart.
- **Screenshots**: `npm run build && npm run screenshots` rewrites `screenshots/` from the synthetic fixtures (ImageMagick, if installed, shrinks the PNGs).

## Deploy

GitHub Pages, from `.github/workflows/deploy.yml`, on every push to `main` (and manually): `npm ci`, `npm run check`, `npm test`, `npm run build`, Playwright on Chromium, then `actions/upload-pages-artifact` of `dist/` and `actions/deploy-pages`. A failing test blocks the deploy. `ci.yml` runs the same checks for pull requests and branches. Node 22. `npm run test:local` is never run in CI.

One-time setup in the GitHub repository: Settings, Pages, Source "GitHub Actions"; custom domain `mask.mangoidiots.com`, with a CNAME record for `mask` pointing at `venkatarangan.github.io`. `public/CNAME` also ships the domain in every build (a deployment through Actions takes the domain from the repository setting, so keep the two the same), and `base` is `/` because the site is served from the domain root.

The vendored models (21 MB in `vendor/models`) are committed; the largest is 9 MB, well inside GitHub's limits. The OCR and pdf.js assets in `public/` are not committed: the build copies them from `node_modules` (pinned by the lock file).
