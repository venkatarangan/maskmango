// Generates the Phase 3 test documents in tests/fixtures: synthetic Aadhaar-style cards with a QR code, a
// photo and bilingual (Devanagari + English) lines, a card with PDF417 and Code128 barcodes, a plain photo
// card, and a Hindi form. Everything is invented (names like "Test Person", payloads like "SPECIMEN-...").
// The only photograph is the public-domain Mona Lisa (tests/fixtures/sources/README.md); the fonts are Noto
// (SIL OFL, tests/fixtures/fonts/README.md). No real person's data or photo is used.
//
//   npm run fixtures:vision     (needs Chromium: npx playwright install chromium)
//
// A separate script from make-fixtures.mjs so that regenerating these leaves the older fixtures
// (PDFs embed dates and ids) byte-for-byte untouched.
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { chromium } from '@playwright/test';
import { writeBarcode } from 'zxing-wasm/writer';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'tests/fixtures');
const read = (...p) => fs.readFileSync(path.join(root, ...p));
const dataUrl = (buf, mime) => `data:${mime};base64,${buf.toString('base64')}`;

// Verhoeff, same as make-fixtures.mjs (a valid-looking synthetic Aadhaar number).
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const INV = [0,4,3,2,1,5,6,7,8,9];
const verhoeff = (body) => { let c = 0; [...body].reverse().forEach((ch, i) => (c = D[c][P[(i + 1) % 8][Number(ch)]])); return String(INV[c]); };
const AADHAAR = '23456789012' + verhoeff('23456789012');
const AADHAAR_SPACED = `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`;

// ---- assets ----
const photo = dataUrl(read('tests/fixtures/sources/mona-lisa-960.jpg'), 'image/jpeg');
const font = (family, file, weight = 400) => `@font-face { font-family: '${family}'; font-weight: ${weight}; src: url(${dataUrl(read('tests/fixtures/fonts', file), 'font/ttf')}); }`;
const FONTS = [font('Noto Deva', 'NotoSansDevanagari-Regular.ttf'), font('Noto Deva', 'NotoSansDevanagari-Bold.ttf', 700), font('Noto Tamil', 'NotoSansTamil-Regular.ttf')].join('\n');
const qr = (text) => QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 400, color: { dark: '#000000', light: '#ffffff' } });
const bar = async (format, text, opts = {}) => (await writeBarcode(text, { format, scale: 3, ...opts })).svg;

const CSS = `
  ${FONTS}
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Liberation Sans', Arial, sans-serif; color: #111; background: #fff; }
  .deva { font-family: 'Noto Deva', 'Liberation Sans', sans-serif; }
  #card { position: relative; overflow: hidden; background: #fffdf5; }
  .abs { position: absolute; white-space: nowrap; }
  .band { position: absolute; left: 0; right: 0; height: 64px; display: flex; align-items: center; justify-content: space-between; padding: 0 30px; font-weight: 700; font-size: 26px; background: #f4a63a; }
  .specimen { position: absolute; left: 0; right: 0; bottom: 0; height: 40px; background: #d33; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 20px; letter-spacing: 3px; }
  .pii { display: inline-block; line-height: 1.25; }
  .photo { position: absolute; background-image: url(${photo}); background-repeat: no-repeat; border: 2px solid #556; background-color: #cfd4da; }
  .qr { position: absolute; width: 200px; height: 200px; }
  .bars svg { display: block; }
`;
const PHOTO_BG = 'background-size: 295px auto; background-position: -62px -52px;'; // head and shoulders in a 230x290 box

const QR_PAYLOAD = 'SPECIMEN-QR-0001 Test Person https://example.invalid/specimen';

async function aadhaarQrFront() {
  return {
    name: 'aadhaar-qr-front', width: 1000, height: 630, format: 'png',
    html: `<div id="card" style="width:1000px;height:630px">
      <div class="band"><span data-keep="header-hi" class="deva">भारत सरकार</span><span data-keep="header">Government of India</span></div>
      <div class="photo" data-pii="face" style="left:40px;top:110px;width:230px;height:290px;${PHOTO_BG}"></div>
      <div class="abs deva" style="left:310px;top:112px;font-size:36px;font-weight:700"><span class="pii" data-pii="name">टेस्ट पर्सन</span></div>
      <div class="abs" style="left:310px;top:168px;font-size:38px;font-weight:700"><span class="pii" data-pii="name">Test Person</span></div>
      <div class="abs deva" style="left:310px;top:238px;font-size:28px"><span data-keep="dob-label-hi">जन्म तिथि</span> / <span data-keep="dob-label">DOB:</span> <span class="pii" data-pii="dob">01/01/1990</span></div>
      <div class="abs deva" style="left:310px;top:290px;font-size:28px"><span data-keep="gender">पुरुष / Male</span></div>
      <img class="qr" data-pii="qr" src="${await qr(QR_PAYLOAD)}" style="left:740px;top:110px" alt="">
      <div class="abs" style="left:310px;top:470px;font-size:54px;font-weight:700;letter-spacing:2px"><span class="pii" data-pii="aadhaar">${AADHAAR_SPACED}</span></div>
      <div class="abs" style="left:40px;top:560px;font-size:22px"><span data-keep="footer-text">Aadhaar - SPECIMEN card for software testing</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}

async function aadhaarQrBack() {
  return {
    name: 'aadhaar-qr-back', width: 1000, height: 630, format: 'png',
    html: `<div id="card" style="width:1000px;height:630px">
      <div class="band"><span data-keep="header-hi" class="deva">भारतीय विशिष्ट पहचान प्राधिकरण</span><span data-keep="header">Unique Identification Authority of India</span></div>
      <div class="abs deva" style="left:40px;top:110px;font-size:26px"><span data-keep="address-label-hi">पता:</span></div>
      <div class="abs deva" style="left:40px;top:150px;font-size:26px"><span class="pii" data-pii="address-regional">द्वारा: टेस्ट पेरेंट,</span></div>
      <div class="abs deva" style="left:40px;top:194px;font-size:26px"><span class="pii" data-pii="address-regional">४२ स्पेसिमेन लेन, सैंपल नगर,</span></div>
      <div class="abs deva" style="left:40px;top:238px;font-size:26px"><span class="pii" data-pii="address-regional">टेस्टविल, कर्नाटक - ५६०००१</span></div>
      <div class="abs" style="left:520px;top:110px;font-size:26px"><span data-keep="address-label">Address:</span></div>
      <div class="abs" style="left:520px;top:150px;font-size:26px"><span class="pii" data-pii="address">S/O: Test Parent,</span></div>
      <div class="abs" style="left:520px;top:194px;font-size:26px"><span class="pii" data-pii="address">42 Specimen Lane, Sample Nagar,</span></div>
      <div class="abs" style="left:520px;top:238px;font-size:26px"><span class="pii" data-pii="address">Testville, Karnataka - 560001</span></div>
      <img class="qr" data-pii="qr" src="${await qr(QR_PAYLOAD)}" style="left:40px;top:330px" alt="">
      <div class="abs" style="left:420px;top:440px;font-size:54px;font-weight:700;letter-spacing:2px"><span class="pii" data-pii="aadhaar">${AADHAAR_SPACED}</span></div>
      <div class="abs" style="left:420px;top:530px;font-size:22px"><span data-keep="footer-text">Aadhaar is a proof of identity (SPECIMEN)</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}

async function barcodeCard() {
  return {
    name: 'barcode-card', width: 1000, height: 630, format: 'png',
    html: `<div id="card" style="width:1000px;height:630px">
      <div class="band"><span data-keep="header">ACME SAMPLE VISITOR PASS</span><span></span></div>
      <div class="abs" style="left:40px;top:100px;font-size:30px"><span data-keep="title">Visitor pass - SPECIMEN</span></div>
      <div class="abs" style="left:40px;top:150px;font-size:24px"><span data-keep="valid">Valid for one day, software testing only</span></div>
      <div class="abs bars" data-pii="qr" style="left:40px;top:220px;padding:14px;background:#fff">${await bar('PDF417', 'SPECIMEN-PDF417-0001 test pass', { scale: 2, ecLevel: 3 })}</div>
      <div class="abs bars" data-pii="qr" style="left:40px;top:420px;padding:14px 24px;background:#fff;width:520px">${await bar('Code128', 'SPECIMEN0001', { scale: 3, withQuietZones: true })}</div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}

async function photoCard() {
  return {
    name: 'photo-card', width: 800, height: 500, format: 'jpeg',
    html: `<div id="card" style="width:800px;height:500px">
      <div class="band"><span data-keep="header">ACME SAMPLE MEMBER CARD</span><span></span></div>
      <div class="photo" data-pii="face" style="left:40px;top:100px;width:230px;height:290px;${PHOTO_BG}"></div>
      <div class="abs" style="left:310px;top:120px;font-size:30px"><span data-keep="title">Member card - SPECIMEN</span></div>
      <div class="abs" style="left:310px;top:175px;font-size:24px"><span data-keep="valid">For software testing only</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}

async function hindiForm() {
  return {
    name: 'hindi-form', width: 1000, height: 600, format: 'png',
    html: `<div id="card" class="deva" style="width:1000px;height:600px;background:#fff">
      <div class="abs" style="left:40px;top:30px;font-size:40px;font-weight:700"><span data-keep="title">आवेदन पत्र (SPECIMEN)</span></div>
      <div class="abs" style="left:40px;top:130px;font-size:34px"><span data-keep="label-name">नाम:</span> <span class="pii" data-pii="name">टेस्ट पर्सन</span></div>
      <div class="abs" style="left:40px;top:200px;font-size:34px"><span data-keep="label-father">पिता का नाम:</span> <span class="pii" data-pii="name">टेस्ट पेरेंट</span></div>
      <div class="abs" style="left:40px;top:270px;font-size:34px"><span data-keep="label-dob">जन्म तिथि:</span> <span class="pii" data-pii="dob">०१/०१/१९९०</span></div>
      <div class="abs" style="left:40px;top:340px;font-size:34px"><span data-keep="label-mobile">मोबाइल नंबर:</span> <span class="pii" data-pii="phone">९८७६५ ४३२१०</span></div>
      <div class="abs" style="left:40px;top:410px;font-size:34px"><span data-keep="label-address">पता:</span> <span class="pii" data-pii="address">४२ स्पेसिमेन लेन, सैंपल नगर,</span></div>
      <div class="abs" style="left:110px;top:470px;font-size:34px"><span class="pii" data-pii="address">टेस्टविल, कर्नाटक - ५६०००१</span></div>
      <div class="abs" style="left:40px;top:550px;font-size:22px"><span data-keep="footer">SPECIMEN form for software testing</span></div>
    </div>`,
  };
}

async function signatureForm() {
  const scribble = `<svg xmlns="http://www.w3.org/2000/svg" width="330" height="120" viewBox="0 0 330 120"><path d="M8 80 C 30 10, 52 110, 74 44 S 112 8, 126 66 S 160 112, 188 34 S 236 14, 246 72 S 292 96, 322 30" fill="none" stroke="#1a237e" stroke-width="4" stroke-linecap="round"/><path d="M20 104 C 90 92, 190 108, 310 96" fill="none" stroke="#1a237e" stroke-width="3" stroke-linecap="round"/></svg>`;
  return {
    name: 'signature-form', width: 900, height: 480, format: 'png',
    html: `<div id="card" style="width:900px;height:480px;background:#fff">
      <div class="abs" style="left:40px;top:30px;font-size:34px;font-weight:700"><span data-keep="title">ACME SAMPLE LOAN FORM (SPECIMEN)</span></div>
      <div class="abs" style="left:40px;top:110px;font-size:26px"><span data-keep="body">I confirm that the details above are correct.</span></div>
      <div class="abs" style="left:40px;top:262px;font-size:30px"><span data-keep="label">Signature:</span></div>
      <div class="abs" style="left:230px;top:215px" data-pii="signature">${scribble}</div>
      <div class="abs" style="left:230px;top:338px;width:340px;border-top:2px solid #111"></div>
      <div class="abs" style="left:40px;top:420px;font-size:22px"><span data-keep="footer">SPECIMEN form for software testing</span></div>
    </div>`,
  };
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg' };
const EXT = { png: 'png', jpeg: 'jpg' };
const scaleBox = (b, k) => ({ x: Math.round(b.x * k), y: Math.round(b.y * k), w: Math.round(b.w * k), h: Math.round(b.h * k) });

const browser = await chromium.launch();
for (const card of [await aadhaarQrFront(), await aadhaarQrBack(), await barcodeCard(), await photoCard(), await hindiForm(), await signatureForm()]) {
  const scale = 2;
  const page = await browser.newPage({ viewport: { width: card.width, height: card.height }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${CSS}</style>${card.html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const regions = await page.evaluate(() => {
    const c = document.getElementById('card').getBoundingClientRect();
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x - c.x, y: r.y - c.y, w: r.width, h: r.height };
    };
    return {
      pii: [...document.querySelectorAll('[data-pii]')].map((el) => ({ category: el.dataset.pii, text: ['face', 'qr', 'signature'].includes(el.dataset.pii) ? '' : el.textContent, bbox: rect(el) })),
      keep: [...document.querySelectorAll('[data-keep]')].map((el) => ({ label: el.dataset.keep, bbox: rect(el) })),
    };
  });
  const bytes = await page.locator('#card').screenshot({ type: card.format === 'jpeg' ? 'jpeg' : 'png', ...(card.format === 'jpeg' ? { quality: 90 } : {}) });
  await page.close();
  const file = `${card.name}.${EXT[card.format]}`;
  fs.writeFileSync(path.join(out, file), bytes);
  fs.writeFileSync(
    path.join(out, `${card.name}.json`),
    JSON.stringify(
      {
        file,
        kind: 'image',
        mime: MIME[card.format],
        width: card.width * scale,
        height: card.height * scale,
        note: 'Synthetic specimen. Boxes are in image pixels. "pii" regions must end up masked; "keep" regions must stay readable. QR payloads are fake ("SPECIMEN-...").',
        pii: regions.pii.map((r) => ({ ...r, bbox: scaleBox(r.bbox, scale) })),
        keep: regions.keep.map((r) => ({ ...r, bbox: scaleBox(r.bbox, scale) })),
        numbers: { aadhaar: AADHAAR },
      },
      null,
      2,
    ) + '\n',
  );
}
await browser.close();
console.log('vision fixtures written to', out);
