// Copies the self-hosted OCR and PDF assets from node_modules into public/ (git-ignored), so the dev
// server and the production build both serve them from our own origin. Nothing is fetched from a CDN.
// Runs automatically before `npm run dev` and `npm run build` (see package.json).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const nm = (...p) => path.join(root, 'node_modules', ...p);
const out = (...p) => path.join(root, 'public', ...p);

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}
function copyDir(from, to, filter = () => true) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (filter(name)) copy(path.join(from, name), path.join(to, name));
  }
}

fs.rmSync(out('ocr'), { recursive: true, force: true });
fs.rmSync(out('pdfjs'), { recursive: true, force: true });
fs.rmSync(out('vision'), { recursive: true, force: true });

// Tesseract.js: worker script, the three LSTM-only cores (the .wasm.js files embed the WASM; which one
// loads depends on SIMD support) and English data. "4.0.0_best_int" is the small integer model
// (about 3 MB gzipped): the same size class as tessdata_fast but more accurate.
copy(nm('tesseract.js', 'dist', 'worker.min.js'), out('ocr', 'worker.min.js'));
for (const core of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  copy(nm('tesseract.js-core', `${core}.wasm.js`), out('ocr', 'core', `${core}.wasm.js`));
}
copy(nm('tesseract.js-core', 'LICENSE'), out('ocr', 'core', 'LICENSE'));
copy(nm('@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), out('ocr', 'lang', 'eng.traineddata.gz'));
// Indian-language data (Settings > Document languages). Served from our origin but NOT precached: a file
// is downloaded the first time a document is processed with that language chosen, then cached.
const LANGS = ['hin', 'tam', 'tel', 'kan', 'mal', 'ben', 'mar', 'guj', 'pan', 'ori', 'urd'];
for (const lang of LANGS) {
  copy(nm('@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`), out('ocr', 'lang', `${lang}.traineddata.gz`));
}

// pdf.js: decoders for JPEG 2000 / JBIG2 / ICC colour, the 14 standard fonts and the CJK CMaps.
// (The PDF worker itself is bundled by Vite via a ?url import.)
copyDir(nm('pdfjs-dist', 'wasm'), out('pdfjs', 'wasm'), (n) => /^(jbig2|openjpeg|qcms).*\.(wasm|js)$/.test(n) || n.startsWith('LICENSE'));
copyDir(nm('pdfjs-dist', 'standard_fonts'), out('pdfjs', 'standard_fonts'));
copyDir(nm('pdfjs-dist', 'cmaps'), out('pdfjs', 'cmaps'));
copyDir(nm('pdfjs-dist', 'iccs'), out('pdfjs', 'iccs'));

// Vision: the QR/barcode reader (zxing-wasm, reader build); onnxruntime-web's WebAssembly runtime and the ONNX
// models for faces, number plates and small text (vendor/models, see its README for sources and licences).
// Loaded only when a page is searched; cached by the service worker on first use, never precached.
copy(nm('zxing-wasm', 'dist', 'reader', 'zxing_reader.wasm'), out('vision', 'zxing_reader.wasm'));
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copy(nm('onnxruntime-web', 'dist', f), out('vision', 'ort', f));
const models = path.join(root, 'vendor', 'models');
for (const [file, served] of [
  ['yunet-2026may.onnx', 'yunet.onnx'],
  ['plate-detector-small-int8.onnx', 'plate-detector.onnx'],
  ['ppocr-v4-det.onnx', 'ppocr-det.onnx'],
  ['ppocr-v3-en-rec.onnx', 'ppocr-rec.onnx'],
  ['ppocr-en-dict.txt', 'ppocr-dict.txt'],
]) copy(path.join(models, file), out('vision', served));

console.log('copy-assets: public/ocr, public/pdfjs and public/vision are up to date');
