# Third-party notices

MaskMango is licensed under the MIT licence. It uses the open-source software below; every licence is MIT-compatible, and no AGPL code is used.

## In the app

| Package | Licence | Use |
| --- | --- | --- |
| [Svelte](https://github.com/sveltejs/svelte) 5 | MIT | User interface |
| [Workbox](https://github.com/GoogleChrome/workbox) (service worker, via vite-plugin-pwa) | MIT | Offline support |
| [Material Symbols](https://github.com/marella/material-symbols) | Apache-2.0 | Icons (a small subset, inlined as SVG paths) |
| [pdf.js](https://github.com/mozilla/pdf.js) (pdfjs-dist) | Apache-2.0 | Reading PDFs, rendering pages; its worker, wasm decoders (OpenJPEG, BSD-2-Clause; JBIG2, Apache-2.0; qcms, MIT; licence files in public/pdfjs/wasm), cMaps, ICC profiles and standard fonts are served from the site |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | MIT | Building the masked PDF |
| [Tesseract.js](https://github.com/naptha/tesseract.js) and tesseract.js-core | Apache-2.0 | OCR engine (WebAssembly build of Tesseract, Apache-2.0) |
| [Tesseract trained data](https://github.com/tesseract-ocr/tessdata_best) via @tesseract.js-data/eng (English, best, integer model) | Apache-2.0 | OCR language data |
| Tesseract trained data for Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia and Urdu, via @tesseract.js-data/hin, tam, tel, kan, mal, ben, mar, guj, pan, ori and urd (same "best, integer" build) | Apache-2.0 | OCR language data, downloaded only when a language is chosen |
| [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (reader build; WebAssembly build of [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp)) | MIT (zxing-wasm), Apache-2.0 (zxing-cpp) | Finding QR codes and barcodes when the browser cannot; the .wasm file is served from the site |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (onnxruntime-web: JavaScript and the single-threaded WebAssembly build) | MIT | Running the photo models; the .wasm and loader are served from the site |
| [YuNet face detector](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) (face_detection_yunet_2026may.onnx, from the libfacedetection.train project of Shiqi Yu and colleagues) | MIT (Copyright 2020 Shiqi Yu) | Detecting faces |
| [License plate detector](https://huggingface.co/tinylens/license-plate-detector-small) (tinylens/license-plate-detector-small, int8 ONNX; D-FINE nano fine-tuned from [ustc-community/dfine-nano-coco](https://huggingface.co/ustc-community/dfine-nano-coco)) | Apache-2.0 | Detecting vehicle number plates. Trained on the Open Images Dataset V7 (boxes by Google LLC under CC BY 4.0; the images carry a CC BY 2.0 licence from their authors) |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) PP-OCRv4 text detection (DBNet) and PP-OCRv3 English text recognition, as ONNX files from [RapidOCR](https://github.com/RapidAI/RapidOCR) (SWHL/RapidOCR) | Apache-2.0 | Finding and reading small text on signs in photos |
| [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) | MIT | Checking phone numbers (uses Google's libphonenumber metadata, Apache-2.0) |
| [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) | Apache-2.0 | Choosing the right OCR core for the browser |

No other code or model is shipped. If a later version adds optional on-device language models (for example through Transformers.js, which would use the same ONNX Runtime Web), they will be listed here when they ship.

Model files, sources, revisions and checksums are in [vendor/models/README.md](vendor/models/README.md); the licence texts sit next to them.

## For building and testing only

Vite, vite-plugin-pwa, workbox-window, @sveltejs/vite-plugin-svelte, @tsconfig/svelte, svelte-check, Vitest, [qrcode](https://github.com/soldair/node-qrcode) (draws the synthetic QR codes in the test documents), pngjs (MIT); TypeScript, Playwright (Apache-2.0). Their dependencies use MIT, Apache-2.0, ISC, BSD, BlueOak, MPL-2.0 or CC licences.

### Test data

- The face in the test documents and in the drawn street scene is Leonardo da Vinci's *Mona Lisa* (public domain), see tests/fixtures/sources/README.md. No real person's photo is used. The number plate and phone number in the street scene are invented.
- The synthetic documents are drawn by scripts/make-fixtures*.mjs; every name, number and photo on them is invented (or the public-domain *Mona Lisa*) and each is marked SPECIMEN. The screenshots in screenshots/ are taken from those files only.
- The Hindi and Tamil text in the test documents is set in [Noto Sans Devanagari and Noto Sans Tamil](https://github.com/notofonts/notofonts.github.io) (SIL Open Font License 1.1), kept in tests/fixtures/fonts with the licence. They are not shipped with the app.

## Branding

The mangoidiots name and logo belong to Venkatarangan Thirumalai and are not covered by the MIT licence.
