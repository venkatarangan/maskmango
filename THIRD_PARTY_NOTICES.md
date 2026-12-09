# Third-party notices

MaskMango is licensed under the MIT licence. It uses the open-source software below; every licence is MIT-compatible, and no AGPL code is used.

## In the app

| Package | Licence | Use |
| --- | --- | --- |
| [Svelte](https://github.com/sveltejs/svelte) 5 | MIT | User interface |
| [Workbox](https://github.com/GoogleChrome/workbox) (service worker, via vite-plugin-pwa) | MIT | Offline support |
| [Material Symbols](https://github.com/marella/material-symbols) | Apache-2.0 | Icons (a small subset, inlined as SVG paths) |

| [pdf.js](https://github.com/mozilla/pdf.js) (pdfjs-dist) | Apache-2.0 | Reading PDFs, rendering pages; its worker, wasm decoders, cMaps, ICC profiles and standard fonts are served from the site |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | MIT | Building the masked PDF |
| [Tesseract.js](https://github.com/naptha/tesseract.js) and tesseract.js-core | Apache-2.0 | OCR engine (WebAssembly build of Tesseract, Apache-2.0) |
| [Tesseract trained data](https://github.com/tesseract-ocr/tessdata_best) via @tesseract.js-data/eng (English, best, integer model) | Apache-2.0 | OCR language data |
| Tesseract trained data for Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia and Urdu, via @tesseract.js-data/hin, tam, tel, kan, mal, ben, mar, guj, pan, ori and urd (same "best, integer" build) | Apache-2.0 | OCR language data, downloaded only when a language is chosen |
| [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (reader build; WebAssembly build of [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp)) | MIT (zxing-wasm), Apache-2.0 (zxing-cpp) | Finding QR codes and barcodes when the browser cannot; the .wasm file is served from the site |
| [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) (@mediapipe/tasks-vision: JavaScript, WebAssembly runtime) | Apache-2.0 | Running the face detector; served from the site, its usage reporting is blocked |
| [BlazeFace short-range face detector model](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf) (blaze_face_short_range.tflite, see vendor/mediapipe/README.md) | Apache-2.0 | Detecting faces |
| [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) | MIT | Checking phone numbers (uses Google's libphonenumber metadata, Apache-2.0) |
| [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) | Apache-2.0 | Choosing the right OCR core for the browser |

Later phases add Transformers.js and Comlink (MIT or Apache-2.0); they will be listed here when they ship.

## For building and testing only

Vite, vite-plugin-pwa, @sveltejs/vite-plugin-svelte, svelte-check, Vitest, [qrcode](https://github.com/soldair/node-qrcode) (draws the synthetic QR codes in the test documents), pngjs (MIT); TypeScript, Playwright (Apache-2.0). Their dependencies use MIT, Apache-2.0, ISC, BSD, BlueOak, MPL-2.0 or CC licences.

### Test data

- The face in the test documents is Leonardo da Vinci's *Mona Lisa* (public domain), see tests/fixtures/sources/README.md. No real person's photo is used.
- The Hindi and Tamil text in the test documents is set in [Noto Sans Devanagari and Noto Sans Tamil](https://github.com/notofonts/notofonts.github.io) (SIL Open Font License 1.1), kept in tests/fixtures/fonts with the licence. They are not shipped with the app.

## Branding

The mangoidiots name and logo belong to Venkatarangan Thirumalai and are not covered by the MIT licence.
