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
| [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) | MIT | Checking phone numbers (uses Google's libphonenumber metadata, Apache-2.0) |
| [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) | Apache-2.0 | Choosing the right OCR core for the browser |

Later phases add Transformers.js, MediaPipe, zxing-wasm and Comlink (all MIT or Apache-2.0); they will be listed here when they ship.

## For building and testing only

Vite, vite-plugin-pwa, @sveltejs/vite-plugin-svelte, svelte-check, Vitest (MIT); TypeScript, Playwright (Apache-2.0). Their dependencies use MIT, Apache-2.0, ISC, BSD, BlueOak, MPL-2.0 or CC licences.

## Branding

The mangoidiots name and logo belong to Venkatarangan Thirumalai and are not covered by the MIT licence.
