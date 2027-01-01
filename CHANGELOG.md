# Changelog

## Unreleased

- "Add to Home Screen" / "Install app" button on the home page, with steps for browsers that cannot prompt.
- Home-screen tags for iPhone and Android, manifest screenshots.
- Search and sharing: fuller page title, structured data, Twitter tags, `sitemap.xml`, `llms.txt`.

## 0.7.0: public release (December 2026)

MaskMango hides personal details in photos and PDFs, entirely in your browser.

- Photos (JPEG, PNG, WebP) and PDFs, up to 10 MB and 50 pages, returned in the same format. Masks are drawn into the pixels; the output has no text layer and none of the original's metadata.
- Finds Indian and US identity numbers, bank and card numbers, phones, emails, dates of birth, names, addresses, QR codes, barcodes, faces and number plates. Eleven Indian languages can be added.
- Reads PDF pages from their text layer and also from scans and pictures, filled-in forms, typed text boxes, stamps and text drawn as shapes.
- Review: show masks, switch categories, undo; tap a word to mask it, or draw a box and copy it to every page. Double-check reads the finished file again.
- Page text: mask a word, a line or a longer stretch, then the same on all pages; search every page and tick the matches to mask; see stored text that cannot be seen. Labels on masks, and the last 4 digits of a number can stay readable.
- Downloads under a random file name, with a switch to keep the original name.
- No upload, sign-up, ads or tracking; works offline after the first visit.

Fixed since 0.6.0: a face photo masked to its frame could keep the photo's last row and column of pixels.

## Development history before the public release

### 0.5.7 (December 2026)

- About page: the MaskMango preview card is shown under the page title. It is kept for offline use once the page has been opened.

### 0.5.6 (December 2026)

More fixes from real cards.

- Passport (faint or sideways scans): the printed passport number is masked even when it is read in pieces, by matching it against the machine-readable lines; the given name is masked under its label when it cannot be read at all; the file number on the back page is masked.
- Voter ID: the older card number format (state code and numbers separated by slashes, such as AP/05/012/0123456) is masked. The relation's name after "Father / Mother" is found when "Husband's Name" is printed on the line below, and a stray letter before a label's colon no longer hides the value. Guesses made over text no reading could make out are dropped.
- Aadhaar card front: no mask on the header strip or on "Government of India", even when OCR garbles the header.
- Wording: the About page and the home page say "mask" instead of "redact or blur".

### 0.5.5 (December 2026)

- Link previews: sharing the site on WhatsApp, LinkedIn, X or Facebook now shows a picture (a dark card with the logo, what MaskMango does, the address, "Free", and an ID card with its details masked). The picture is not part of the offline download.

### 0.5.4 (December 2026)

Review screen and home page.

- Edit is now a button (pencil icon) where the switch was. While you edit it reads Commit (check icon); pressing it ends Edit mode. Edits apply as you make them, and Undo still works afterwards. The E key does the same.
- The Download, Share, Double-check and Start over buttons stay pinned to the bottom of the window while you scroll the preview; on phones they sit two to a row.
- Masks and their outlines no longer show through the pinned buttons.
- On the smallest phones (320-360 px) the app bar shows the logo without the name, so About, Source code and Settings stay on screen.
- The home page opens with what Mask Mango is, linked to the About page, and mentions Social Security numbers.

### 0.5.3 (December 2026)

Fixes found on real Aadhaar, eAadhaar, PAN, voter ID and passport scans: fewer masks on the card's own printing, more of the personal details caught.

- QR codes: the emblem, the coloured header, a photo, a seal or a signature is no longer taken for a QR code. A box the lenient search finds must be two-toned and evenly patterned all over, and a box with readable words in it is dropped.
- The issuer's own helpline and e-mail (UIDAI's 1947, 1800 300 1947, help@uidai.gov.in) and Indian toll-free 1800 numbers are no longer masked.
- eAadhaar PDFs that paint every letter twice (for a bold look) are read once, so the Aadhaar number is found; two numbers printed far apart on one line are found separately.
- Passport pages scanned sideways are read turned a quarter: the machine-readable lines, the date of birth and the name are masked. On the back page, the father's, mother's and spouse's names, the address and the old passport number are masked. A stray speck before the machine-readable line no longer hides it.
- PAN card: the name under a "NAME" label (the bilingual layout of the 2000s) is masked; an old, faded photo the face finder cannot see is masked from where PAN cards print it.
- US Social Security card: the number and the name under it are masked, not the printed notes. Small, sharp pictures placed in a PDF are read at their own resolution.
- A mask no longer runs as one bar across two cards printed side by side, and number-plate patterns are not looked for on ID cards.

### 0.5.2 (December 2026)

Fewer false alarms on ordinary pages, and sturdier reading of crooked, dim and soft pictures of ID cards.

- Aadhaar front is no longer guessed from a bare 12-digit number, a date and "Gender". It now needs an Aadhaar word (Aadhaar, UIDAI, Unique Identification, enrolment, a Virtual ID line, the full "Government of India" without a tax header) with a birth label, or a number whose Verhoeff check digit is right together with a date, a gender word and a birth label. "DOS" (date of service) is never a birth label; "DOR" counts only next to a valid number. Surveys, claim sheets, clinic forms and order pages stay untouched.
- PAN card: a PAN-shaped token with the words "Income Tax" is no longer enough (a payslip's date lines were taken for a date of birth). The card needs its own header (the department with "Govt. of India"), the "Permanent Account Number" label or e-PAN wording on a short page, or a very short page with the token and the tax header. The Aadhaar back needs an Aadhaar word or a valid number besides "C/O" and a PIN, so a delivery label with a tracking number is not one.
- A table of numbers is no longer masked as a QR code: without a recognised ID card three finder patterns are needed (two only on an ID card), each finder must be a real ring (checked across the diagonals too), ruled lines with text are rejected, and the box may not cover more than a quarter of the page.
- Passport machine-readable lines: a given name like INDIRA no longer masks "INDIA" (and does not grow into "REPUBLIC OF INDIA"), and the surname BARTH no longer masks "Birth" labels. Header and label words are never taken for a name; names of up to four letters must match exactly, longer ones with one look-alike edit and the same first letter.
- Dates are not phone numbers: a run of issue and expiry dates is no longer masked as a phone number.
- A mask taller than three line heights that is not an address, face, code or signature is dropped as a misread.
- OCR of crooked, dim and soft pictures: the text angle is found (projection profile, minus 8 to plus 8 degrees) and a copy turned level is read as an extra reading, with word boxes mapped back to the unturned picture; documents up to 3000 px get the extra readings (plain, level-stretched and sharpened, and locally contrast-equalised), at 3x as before and, for very small print, also at the size that brings the words to 38 px. A page may spend 8 seconds on the extras; large scans are read at 2500 px. New `equaliseLocally` (CLAHE) image step. Combining readings no longer lets a one-pixel sliver (a rule read as a number) stand for a real word.
- Measured on 72 perturbed copies of the eight real ID samples (62 expected regions each; before to after): turned +3 degrees 43 to 50, turned -3 degrees 46 to 48, JPEG quality 60 47 to 50, 0.7x 44 to 46, 1.5x 50 to 50, dimmed 53 to 53, cropped 5% 52 to 52, slanted 52 to 50, originals 60 to 60 (62 of 62 on the local real-sample test). Not yet reached: 56 of 62 for every type. Remaining gaps: faint ghost photos, QR codes on soft copies, the small second MRZ line of one passport, and a PAN date of birth that OCR cannot read on a slanted or shrunk card.
- Tests: synthetic false-positive fixtures (`npm run fixtures:misfires`, end-to-end checks in `tests/e2e/misfires.spec.ts`), unit tests for each fix, and `npm run test:local:perturb`, a local-only run of the real ID samples turned, recompressed, shrunk, enlarged, cropped, dimmed and slanted.

### 0.5.1 (December 2026)

Docs, About, screenshots. No change to detection or masking.

- README rewritten to be short, with screenshots; new DEVELOPER.md (pipeline, module map, frameworks and models with licences and sizes, privacy architecture, how to add a detector, testing, deployment) and PRIVACY.md (plain-language policy, effective 2026-12-10).
- The privacy policy is also a page of the app, `/privacy/`, linked from the footer and the About page (precached, works offline).
- About page: new "Open source" credits list, "Built with AI" and "Books by the author" sections, in the style of PDFMango's.
- `screenshots/` (home, progress, masked result, Edit mode, Double-check, an ID image, phone, dark theme) made by `npm run screenshots` from the synthetic fixtures only.
- package.json: repository, bugs and homepage fields, Node 22 in `engines`. THIRD_PARTY_NOTICES brought up to date (the Comlink line removed: it is not used). Workflows: job time limits and a note that `test:local` is not run in CI. More ignore rules.
- Tests: end-to-end checks for the new About sections and the privacy page.

### 0.5.0 (December 2026)

Better ID documents: Aadhaar, PAN and passport pages that were only partly masked are now caught, including low-resolution, soft and skewed pictures.

- Passport machine-readable lines: the first line is accepted for any document code and issuer (not just `P<`), a second line is found from its structure even when OCR garbles the first, and TD1 and TD2 layouts are read. The passport number, surname, given names and date of birth from those lines are looked for elsewhere on the page (fuzzy, tolerant of look-alike characters) and masked wherever they are printed. The lines get a slightly larger margin, because the mask must cover all of the small type.
- Document type from structure, not only from a header: a card whose header OCR failed is still recognised by its number layout, PIN code, MRZ, QR and labels. A loosened PAN header and fuzzy header keywords. On a recognised card validation prefers recall: a 12-digit number that fails the Verhoeff check, a loosely read date, or a misspelt label is still masked.
- PAN cards, old and new layouts: name, father's name and date of birth by position, including a date OCR could not read (the line under the father's name).
- Aadhaar front without a readable header: the name lines are found below the colour banner; lines wider than 60 percent of the card are rejected. Aadhaar back: the address block, including a Hindi block above the English one, is found without running into the QR code. A Virtual ID mask includes its "VID" label.
- QR codes and barcodes are located without decoding (finder patterns, square texture, parallel bars) when zxing reads nothing, so a soft or small code is still masked. Used where a code is expected (Aadhaar, PAN).
- Faces on a document: the mask grows to hair, ears and shoulders (35 percent wider, 50 percent up, 25 percent down) or to the photo frame, never above the colour header band. Small pictures are enlarged before face detection.
- Tighter, steadier boxes: weak, far-away words are dropped from a mask, absurdly wide OCR word boxes are repaired, and each box on a recognised card is fitted to its ink (cut down when too tall, grown when too short). The margin around a mask stops at the label above or beside it, and is capped to about one line.
- OCR passes: English alone first, then a separate English plus selected languages pass, with the findings joined. Enabling Hindi can no longer lose a finding the English-only run had. Small pictures are also read at 2x and with a contrast pass.
- A label line ("Employee ID: 0042") is no longer taken as the value of a name label whose own value could not be read.
- Coverage check: each recognised document type has expected fields (for example Aadhaar front: number, name, date of birth, photo). When one is missing a warning appears in the result summary and in Double-check, and drawing a box counts as filling a gap. Double-check also reports how many readable words remain outside the masks, as information.
- Tests: synthetic-layout unit tests for each of the above (MRZ forms, echo, structural types, fuzzy labels, PAN layouts, tight boxes, readings, a generated QR code for the locator, snapping, banner and layout steps, coverage warnings), 601 in all. `npm run test:local` checks eight real ID samples and three photos against a private expected-regions file.

### 0.4.0 (December 2026)

Everyday photos (Phase 3.5): people, number plates and small print on signs, not just ID cards.

- Photo or document: each picture is classified after the first OCR pass (text share, card templates and ID labels, size, colour and edge statistics). ID cards and scans behave exactly as before. Photos get a "Photo mode" note and the scene search below; ID cards do not download the photo-only models.
- Faces (on by default): YuNet (OpenCV Zoo, MIT) on ONNX Runtime Web replaces MediaPipe BlazeFace. Overlapping 640 px windows over an image pyramid (full size, half, quarter), non-maximum suppression, a landmark sanity check, and a re-look at three canonical sizes that tells real faces from clothing patterns, painted lettering and wire tangles. Every visible face is masked, back-of-head views included. On the owner's three street photos BlazeFace found 2 faces between them; the new detector finds 7, 13 and 9, all of them real, with no false positives (see "Measured" in the README).
- Vehicle number plates (new category, on by default, chip "Number plate"): a small plate detector (D-FINE nano fine-tuned on Open Images plates, Apache-2.0) over a tile pyramid, plus a text rule for Indian registrations (state, district, series, number; the Bharat series; OCR look-alike repair; "Vehicle No" and "Reg No" labels raise confidence).
- Small text in photos: PP-OCR text detection (DBNet) finds text lines at any angle; each is straightened, enlarged, contrast-normalised and read with the PP-OCR English recogniser (Apache-2.0). The words go to the phone, email, ID-number and plate rules only (not to label or template logic). A line of mostly digits on a sign is masked whole as a phone number, because blurred signs lose their first and last digits. At most 150 regions per picture.
- Double-check re-runs the face and plate search and the small-text search on the output of a photo.
- The scene search runs in a Web Worker (the page keeps painting; Cancel stops it), with an in-thread fallback. The ONNX Runtime WebAssembly (14 MB, single-threaded, no proxy worker) and the models (YuNet 0.2 MB, plates 7 MB, text detector 4.7 MB, recogniser 9 MB) are self-hosted, loaded on first use, cached by the service worker and never precached. The Content-Security-Policy is unchanged. MediaPipe (15 MB of WebAssembly), its fetch guard and its dependency are gone.
- A face mask grows to the photo frame where one is found, as before; settings and chips know the new category.
- Tests: unit tests for YuNet decoding, landmark checks, merging and the re-look rule, tile planning, plate decoding and merging, text-region geometry (rotated rectangle to bounding box, straightening), CTC decoding, crop preparation, the classifier, the plate rules and the scene-word rules; a drawn street scene with posters of the Mona Lisa, a car with an invented plate and a shop board with an invented phone number (`npm run fixtures:scene`); end-to-end photo tests; a local-only regression run on real photos and ID samples (`npm run test:local`, needs a `test-samples/` folder that is never committed).

### 0.3.0 (December 2026)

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

### 0.2.0 (December 2026)

Review and verify (Phase 2), plus fixes from the review of Phase 1.

- Edit mode: tap a mask to show what is under it (dashed outline) and again to mask it; drag to draw your own masks with mouse, touch or pen (small x to delete); category chips switch a whole category off or on for the file; undo and redo; zoom, fit and scroll; keyboard access (E, Tab, Space, Delete, Ctrl/Cmd+Z).
- The original pages are kept until Start over; the preview and the download are always rebuilt from them and your current masks. Download prepares the file from the current state.
- Double-check: opens the real output file again, reads it with a fresh OCR worker and different preprocessing (enlarged, black and white), runs all detectors, and for PDFs checks for text, annotations, attachments, document details and XMP. Residual findings come with a crop from the output and a "Mask these too" button; masks you switched off are reported as information, never as leaks. Settings: "Double-check automatically" runs it in the background.
- Detection fixes: names starting with initials or short words; addresses that contain a number mid-line or start with one; Aadhaar and card numbers with a stray serial, year, CVV or expiry next to them; dates of birth with spaces or two-digit years; "Account:" labels without "No"; UnionPay cards; MRZ lines with garbled filler characters; S/O lines that carry an address; weaker findings that cover extra words are no longer dropped.
- PDFs: text-layer word boxes are measured with the item's font and given room between words; values typed into form fields are read and masked; pictures placed on digital pages are OCRed; a bug in the order of successive transforms when locating pictures is fixed.
- The OCR worker is released on Start over and after the page has been hidden for a while; a shared file is removed from the cache even if reading it fails.

### 0.1.0 (December 2026)

Core (Phase 1): masking works for photos and PDFs.

- Open JPEG, PNG, WebP and PDF files; read PDF text layers with pdf.js, and run OCR (Tesseract.js, English) on photos and scanned pages. Password-protected PDFs ask for the password.
- Detection: Aadhaar and VID (Verhoeff), PAN, passport and MRZ (check digits), Voter ID, driving licence, GSTIN, IFSC, bank accounts, cards (Luhn), SSN, phone, email, date of birth, plus names and addresses through label proximity and templates for Aadhaar, PAN, passport and voter cards. OCR look-alike characters (O/0, I/1, S/5, B/8) are tolerated.
- Redaction with padded, noisy solid fills; output in the same format as the input. Images lose EXIF; PDFs are rebuilt as flattened pages with no text, metadata or attachments from the source.
- Progress messages with Cancel, a masked preview with a "Show original" switch and a per-category summary, Download and Share buttons.
- Web Share Target (share a file to the installed app), paste from the clipboard, and a camera button on touch devices.
- OCR and PDF engine files are served from the site itself, work under the strict Content-Security-Policy, and are cached for offline use.
- Synthetic test documents with JSON answer files (`npm run fixtures`); unit tests for validators, rules, labels, templates, redaction, export and loading; end-to-end tests for every fixture, including offline and share-target runs.

### 0.0.1 (December 2026)

Scaffold (Phase 0). No detection or redaction yet.

- Svelte 5, Vite and TypeScript app shell in the look of PDFMango: header, home page with a drop zone, About page, footer, light and dark themes.
- The drop zone accepts JPEG, PNG, WebP and PDF up to 10 MB and shows the name, size and type, or says why a file is rejected. Nothing is processed yet.
- Settings drawer (what to hide, look, PDF resolution, double-check) that saves your changes in the browser's local storage, with Reset.
- Installable and offline after the first visit (service worker precaches the app shell). The Web Share Target is declared in the manifest; handling arrives in Phase 1.
- Strict Content-Security-Policy on the built pages: scripts, connections, images and workers from the site itself only.
- All defaults in `src/config.ts`.
- Tests: Vitest unit tests, and Playwright end-to-end tests that fail if any request goes to another origin.
- GitHub Actions: tests and Pages deployment.
