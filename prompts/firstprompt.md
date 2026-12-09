# MaskMango — Spec & Plan (mask.mangoidiots.com)

> Living reference for the project. v1 of this file: 2026-12-09 (brief); v2: 2026-12-09 (decisions + full plan).
> All open questions resolved on 2026-12-09 (see Part H).

---

## Part A — The brief (revised)

### A1. Goal
A **self-contained, offline-capable PWA** that detects and redacts Personally Identifiable
Information (PII) in **images and PDFs**, running **100% in the browser**. No file content,
extracted text, or metadata ever leaves the device. Open source. Part of the Mango series
(sibling of PDFMango at https://pdf.mangoidiots.com/).

- URL: **https://mask.mangoidiots.com** (GitHub Pages + custom domain)
- Display name: **MaskMango** (follows the PDFMango pattern)
- License: **MIT** (all chosen dependencies are MIT / Apache-2.0 / BSD; no AGPL — so no MuPDF,
  unlike PDFMango)

### A2. Principles
1. **Privacy is absolute** — zero network calls carrying user data; no analytics (no GA).
2. **Minimum friction** — drop a file → redacted result ready → one Download button.
   Everything has a sensible default; settings are optional.
3. **Capability-adaptive** — the UI only offers what the device/browser can actually do,
   and upgrades detection quality when optional AI layers are available.
4. **Safe by construction** — redaction destroys pixels; PDFs are flattened; metadata stripped.
5. **Honest** — the app says detection is best-effort and makes review + verification easy.

### A3. Inputs & limits
| Type | Formats | Limits |
|---|---|---|
| Image | JPEG, PNG, WebP | ≤ 10 MB; long edge downscaled for OCR only (redaction at full res) |
| PDF | Digital (text layer) and scanned | ≤ 10 MB, ≤ 50 pages; password-protected → ask password |

Input methods: drag-drop anywhere, "Choose file", paste (Ctrl+V), camera capture on mobile,
Web Share Target (installed PWA appears in the phone's Share sheet).

### A4. Output
- **Same format as input.** Image → same type (JPEG quality ≈ original/0.92), EXIF/GPS stripped
  by re-encode. PDF → rebuilt from redacted page rasters (flattened: no text layer, no original
  objects, metadata cleared). Page size preserved.
- **PDF resolution — default "Same as original"**: for scanned pages, use the effective DPI of the
  page's main embedded image (image pixels ÷ placed size in inches, read via pdf.js operator list),
  clamped to 100–300. For digital (vector/text) pages, or when unsure → **150 DPI**.
  Settings override: **Small (100 DPI) · Medium (150 DPI) · Large (300 DPI)**.
- File name: `<original>-masked.<ext>`.
- Mobile: Web Share API ("Share") in addition to Download.

---

## Part B — Detection

### B1. Categories

**Default ON**
| Category | Method |
|---|---|
| Aadhaar (12-digit, VID 16-digit, masked `XXXX XXXX 1234`) | regex + **Verhoeff** checksum + label context |
| PAN | `[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]` |
| Passport no. (IN `[A-Z]\d{7}`, US 9-digit, generic with label) + **MRZ** lines | regex + label; MRZ via `<<<` pattern + ICAO check digits |
| US SSN | regex excluding never-issued ranges (000/666/9xx, 00, 0000) |
| Voter ID (EPIC), Driving Licence (IN), GSTIN, IFSC | regex + structure checks |
| Bank account no., credit/debit card | label context; **Luhn** for cards |
| Phone / mobile | `libphonenumber-js` (default region from browser locale, IN fallback) |
| Email | regex |
| Date of birth | date patterns near DOB/Birth/जन्म labels |
| Names | label rules (Name, Father/Mother/Husband/Spouse, S/O D/O W/O C/O) → upgraded by NER/LLM |
| Address | label rules (Address/पता … up to PIN/ZIP line) → upgraded by NER/LLM |
| QR codes / barcodes | native `BarcodeDetector`, fallback `zxing-wasm` (Aadhaar Secure QR holds all PII) |
| Face photo | MediaPipe Face Detector (BlazeFace short-range, ~0.2 MB model) |

**Default OFF (opt-in)**: nationality/country, place of birth, age, sex/gender, height, weight,
blood group, eye colour, identification marks, religion, caste/category, marital status,
occupation/employer, issue/expiry dates, signature (best-effort), custom keywords/regex.
These use label-proximity rules (label → value on the same line / right / below).

### B2. Detection layers (stacked; each optional layer only adds recall)
| Layer | What | Size | Default |
|---|---|---|---|
| **L0 Core** | PDF text layer or OCR (Tesseract.js, `eng` fast) + regex/validators + label rules | ~5 MB, self-hosted | Always |
| **L1 Vision-lite** | QR/barcode + face detection | ~1–3 MB (MediaPipe WASM ~ larger, lazy) | ON, lazy-loaded |
| **L2 NER** | Small int8 NER model via Transformers.js (person/location/org) | ~60–70 MB, self-hosted, lazy | ON when device OK*, else offered |
| **L3a Gemini Nano** | Chrome built-in Prompt API (`LanguageModel`) | Chrome downloads it, 0 bytes from us | Auto-used if `available`, toggle in Settings |
| **L3b Qwen (WebGPU)** | Small Qwen 3.5 (≈0.8B, q4) via Transformers.js WebGPU | ~0.6–1 GB | OFF; opt-in in Settings |

\* "device OK" = not Save-Data, `deviceMemory ≥ 4` (where exposed). Otherwise Settings shows
"Better name & address detection (65 MB download)".

**How the LLM layers are used (key design):** LLMs **never return coordinates**. We send the
*OCR'd text lines with numeric word IDs* (local, in-browser) and ask for a JSON list of
`{wordIds, category}` using structured output (`responseConstraint` JSON schema for Gemini Nano;
constrained/validated JSON for Qwen). We map word IDs back to OCR boxes. This is accurate,
cheap, and hallucination-safe (unknown IDs are dropped). LLM results are **additive only** — they
can add boxes, never remove L0 detections. Image input to the LLM is *not* used in v1.

### B3. Capability detection → adaptive UI
On startup (and in Settings) probe: `'LanguageModel' in self` + `LanguageModel.availability()`,
`navigator.gpu` + adapter, `BarcodeDetector`, `navigator.deviceMemory`, `connection.saveData`,
storage estimate. The category list shows per-category quality badges
(e.g. *Names — Basic* → *Names — Enhanced (AI)*). Unavailable options are hidden, not greyed
with jargon. Gemini Nano status: "Ready / Downloadable (Chrome will download ~2–4 GB) /
Not supported on this browser".

### B4. Languages
OCR `eng` bundled. Settings → "Document languages" lets users add Hindi, Tamil, Telugu, Kannada,
Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Urdu (tessdata_fast, 1–3 MB each), all
**self-hosted**, downloaded on demand and cached by the service worker. Label dictionaries include
the regional-script labels for those languages (e.g. नाम, पता, जन्म तिथि, பெயர், முகவரி).

---

## Part C — Redaction, review, verification

### C1. Redaction
1. Expand each box by padding (default 15% of line height, min 3 px).
2. Solid fill `#1c1c1c` (Settings: black / dark grey) — **destroys pixels**.
3. Overlay per-pixel random noise inside the box (`crypto.getRandomValues`, grey ±24) —
   anti-inpainting texture. Noise strength: Low / Medium (default) / High.
4. Faces: same fill + noise (no blur; blur is reversible).

### C2. Review (optional, zero-friction)
Two explicit user features (requested 2026-12-09, built in Phase 2):
1. **Undo a single redaction** — in Edit mode, tap/click any automatic mask to un-mask just that
   one (shown as a dashed outline); tap again to re-mask. Undo/redo (Ctrl/Cmd+Z) also covers it.
2. **Manual rectangle redaction** — in Edit mode, drag on any area to add a mask (mouse, touch,
   pen); manual masks get the same fill + noise, can be deleted (×), and survive re-renders.
Both are reflected in the exported file and respected by Double-check (deliberate un-masks are
reported as info, not as leaks).

Result appears already redacted. Toolbar: *Show original / Show masked*, tap a box to un-mask,
draw to add a box, category chips to toggle groups. No "confirm" step required to download.

### C3. Verification (optional, after generation)
Button **"Double-check"** (plus Settings toggle *Auto-verify*, default OFF):
- Re-OCR the **redacted output** independently (fresh worker, higher-sensitivity pass) and re-run
  all detectors on it.
- Re-scan for QR/barcodes and faces.
- PDFs: confirm the output has no text layer (`getTextContent()` empty), no metadata, no
  attachments/annotations.
- Result: ✅ "No PII detected in the output" or a list of residuals with **"Mask these too"**
  (one tap, then re-export). Never blocks download.

---

## Part D — Privacy & security model
- Every asset self-hosted (JS, WASM, fonts, traineddata, NER model, MediaPipe). No CDN.
- **CSP meta tag**: `default-src 'self'; connect-src 'self' blob: data:; script-src 'self'
  'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' blob: data:; style-src 'self'
  'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'`.
  When the user enables Qwen, models are fetched from Hugging Face, so `connect-src` also allows
  only `https://huggingface.co` and its file CDN hosts (see D1). Nothing else.
- No analytics, no cookies, no error reporting service.
- Settings stored in `localStorage` only; user files never persisted (no IndexedDB/OPFS of files);
  object URLs revoked and canvases cleared on "Start over".
- Service worker precaches app shell → fully offline after first visit; optional AI assets are
  runtime-cached on first opt-in.
- A Playwright test fails the build if any request goes to a non-allowlisted origin.
- README section "Verify it yourself" (DevTools → Network, go offline and it still works).

**D1 — where Qwen weights come from (decided).** GitHub Pages caps files at 100 MB and sites at
~1 GB, so the 0.6–1 GB Qwen model can't be self-hosted there. It is downloaded from
**Hugging Face** only after the user enables Qwen, with a clear notice: "Downloads model files
from huggingface.co (one time, ~X MB). Your documents are never sent." Pin the model repo +
revision (commit hash) in `config.ts`. Model files are cached by the browser for offline reuse.
The NER model (~65 MB) and everything else *is* self-hosted on Pages.

---

## Part E — Architecture

### E1. Stack
| Concern | Choice | License |
|---|---|---|
| UI framework | **Svelte 5 + TypeScript** (same as PDFMango) | MIT |
| Build | Vite | MIT |
| PWA | vite-plugin-pwa (Workbox) | MIT |
| Worker RPC | Comlink | Apache-2.0 |
| PDF read/render | pdf.js (`pdfjs-dist`) | Apache-2.0 |
| PDF write | pdf-lib | MIT |
| OCR | Tesseract.js (+ tessdata_fast) | Apache-2.0 |
| NER / Qwen | Transformers.js (`@huggingface/transformers`), ONNX Runtime Web | Apache-2.0 / MIT |
| Faces | `@mediapipe/tasks-vision` | Apache-2.0 |
| Barcodes | native BarcodeDetector → `zxing-wasm` fallback | MIT |
| Phones | libphonenumber-js | MIT |
| Icons | Material Symbols SVG (as PDFMango) | Apache-2.0 |
| Tests | Vitest + Playwright | MIT / Apache-2.0 |

`THIRD_PARTY_NOTICES.md` lists all, as in PDFMango.

### E2. Module layout
```
src/
  app/            Svelte UI: DropZone, Viewer (canvas + box overlay), Toolbar, Settings, About
  core/
    load/         image.ts, pdf.ts (pdf.js render + text layer)       → PageImage + Word[]
    ocr/          ocr.worker.ts (Tesseract), languages.ts
    detect/
      types.ts    Word {id,text,bbox,line}, Finding {category,wordIds|bbox,source,confidence}
      rules/      aadhaar.ts pan.ts passport.ts mrz.ts ssn.ts phone.ts email.ts card.ts …
      validators/ verhoeff.ts luhn.ts mrz-check.ts
      labels/     label dictionaries (en + Indic), proximity matcher
      ner.worker.ts, llm/ gemini-nano.ts, qwen.worker.ts, prompt.ts, schema.ts
      vision/     barcode.ts, face.worker.ts
      merge.ts    union/dedupe findings, word-ids → boxes
    redact/       redact.ts (fill + noise + padding)
    export/       image-export.ts, pdf-export.ts (pdf-lib), filename.ts
    verify/       verify.ts
    capabilities.ts
  config.ts       all defaults in one place (like pdfmango.config.ts)
public/           icons, brand, tessdata/, models/ner/, mediapipe/
tests/            unit (detectors on synthetic strings), e2e (Playwright, synthetic docs)
```

### E3. Pipeline per page
`load → (text layer | OCR) → Word[] → rules + labels (L0) ∥ barcode/face (L1) → NER (L2) →
LLM (L3) → merge → redact (full-res canvas) → export`. Pages processed sequentially, progress
shown per page; each heavy step in a Web Worker; OffscreenCanvas where available.

### E4. Defaults (`config.ts`)
Max file 10 MB; max pages 50; OCR lang `eng`; PDF DPI "same as original" (fallback 150); fill `#1c1c1c`; noise Medium;
padding 15%; default-ON categories per B1; L1 ON; L2 auto; L3a auto-if-ready; L3b OFF;
auto-verify OFF; output same format; theme follows system.

---

## Part F — UX & branding (match PDFMango)
- Header: mangoidiots logo + "MaskMango"; nav: About, Source code. Footer: "A mangoidiots.com
  project", version, "Free and open source (MIT)".
- Home: one-line promise + big drop zone + privacy line, e.g.
  *"Hide Aadhaar, PAN, passport, phone numbers, names and addresses in photos and PDFs. Your files
  never leave your device: no upload, no sign-up, no ads, no tracking."*
- Flow: drop → progress ("Reading page 2 of 5…") → masked preview → **Download** (+ Share on
  mobile) · *Double-check* · *Edit boxes* · *Start over*.
- Settings drawer: What to hide (category toggles with quality badges) · Look (colour, noise,
  padding) · Languages · AI helpers (NER, Gemini Nano, Qwen with status/size) · Output (DPI,
  JPEG quality) · Reset.
- About page: how it works, limits/disclaimer ("best effort — always review"), Built with AI
  (Claude), author note, links.
- Accessible (keyboard, labels, contrast), light/dark, mobile-first, installable.

---

## Part G — Delivery plan

| Phase | Scope | Exit criteria |
|---|---|---|
| **0 Scaffold** | Svelte+Vite+TS, PWA, CSP, config, CI (lint/test/build), Pages deploy, branding shell | Deployed empty shell offline-capable; network-egress test green |
| **1 Core** | Image+PDF load, text layer, OCR (eng), L0 rules/validators/labels, redaction, export same format, Download/Share | Synthetic Aadhaar/PAN/passport/SSN/payslip samples masked correctly; PDF output has no text |
| **2 Review & verify** | Box editing, category toggles, Double-check | Residual detection works on deliberately under-masked sample |
| **3 Vision-lite + languages** | QR/barcode, faces, Indic tessdata on demand + regional labels | Aadhaar QR + photo masked; Hindi label sample works |
| **3.5 Photos** | Everyday photos as first-class: photo-vs-document classifier; all faces (YuNet small-face detector on onnxruntime-web, fused/replacing BlazeFace); **vehicle number plates** (MIT plate-detector ONNX + plate regex); **small text in scenes** (text-region detector, e.g. PP-OCR det ONNX, Apache-2.0 → crop/deskew/upscale → OCR) so phone numbers on signs are caught; local-only real-sample regression test | All visible faces and plates in owner's sample photos masked; sign phone numbers masked; synthetic suite still green |
| **4 AI layers** | Capabilities probe, NER (L2), Gemini Nano (L3a), Qwen WebGPU (L3b), adaptive UI | Names/addresses in free text caught; graceful fallback on unsupported devices |
| **5 Polish & release** | About, README, notices, a11y, perf on low-end Android, v1.0 tag | Lighthouse PWA/a11y pass; manual test matrix (Chrome/Edge/Firefox/Safari, Android/iOS) |

Test data: **synthetic only** (generated fake IDs with valid checksums) — never real PII in repo.

### G1. Working agreement (AI models)
- **Opus** — architecture, planning, tricky design calls (this document).
- **Sonnet** — implementation, one phase / module at a time from this spec.
- **Sonnet / Haiku** — verification: unit tests, review against this spec, e2e runs.

---

## Part H — Decisions log
| # | Decision | Date |
|---|---|---|
| 1 | Name/URL: mask → mask.mangoidiots.com | 2026-12-09 |
| 2 | PDF output flattened to images (text not selectable) — approved | 2026-12-09 |
| 3 | OCR English by default; other languages opt-in from Settings | 2026-12-09 |
| 4 | License MIT (no AGPL deps) | 2026-12-09 |
| 5 | Optional AI: Gemini Nano (Chrome built-in) + Qwen on WebGPU, as Settings choices | 2026-12-09 |
| 6 | QR, faces, names, addresses as granular choices; UI adapts to available capabilities | 2026-12-09 |
| 7 | Optional post-generation verification ("Double-check"), never blocks | 2026-12-09 |
| 8 | Minimum friction; defaults for everything | 2026-12-09 |
| 9 | No analytics at all (differs from PDFMango, which uses GA) | 2026-12-09 |
| 10 | Display name **MaskMango** | 2026-12-09 |
| 11 | Framework **Svelte 5** + Vite + TS (match PDFMango) | 2026-12-09 |
| 12 | Qwen weights from Hugging Face, opt-in only, pinned revision | 2026-12-09 |
| 13 | PDF DPI default = same as original (fallback 150); Small/Medium/Large override | 2026-12-09 |
| 14 | Per-item un-mask + manual rectangle masks (Phase 2), Sonnet verifies them and their side effects | 2026-12-09 |
| 15 | Everyday photos are first-class: mask all faces (slower is OK) | 2026-12-09 |
| 16 | New categories: vehicle number plates (default ON); phone numbers on signs via small-text OCR | 2026-12-09 |
| 17 | Owner's real samples in test-samples/ (gitignored, local only) drive a local regression test; ID samples to follow | 2026-12-09 |
