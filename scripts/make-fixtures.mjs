// Generates the synthetic test documents in tests/fixtures (images and PDFs) plus a JSON sidecar for
// each one listing where the fake personal data sits. Everything here is invented: names like
// "Test Person", numbers built with valid checksums, every document marked SPECIMEN. No real data.
//
//   npm run fixtures     (needs Chromium: npx playwright install chromium)
//
// Fixtures are committed, so tests do not depend on the fonts of the machine that runs them.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const out = path.resolve(import.meta.dirname, '../tests/fixtures');
fs.mkdirSync(out, { recursive: true });

// ---- number generators (same algorithms as src/core/detect/validators) ----
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const INV = [0,4,3,2,1,5,6,7,8,9];
function verhoeffCheck(body) {
  let c = 0;
  [...body].reverse().forEach((ch, i) => (c = D[c][P[(i + 1) % 8][Number(ch)]]));
  return String(INV[c]);
}
function mrzDigit(field) {
  const v = (ch) => (/\d/.test(ch) ? Number(ch) : ch === '<' ? 0 : ch.charCodeAt(0) - 55);
  return [...field].reduce((s, ch, i) => s + v(ch) * [7, 3, 1][i % 3], 0) % 10;
}

const aadhaarBody = '23456789012';
const AADHAAR = aadhaarBody + verhoeffCheck(aadhaarBody);
const AADHAAR_SPACED = `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`;
const PAN = 'AZXPP4821K';
const PASSPORT_NO = 'M5839204';
const SSN = '512-48-7391';

const docNo = (PASSPORT_NO + '<').slice(0, 9);
const dob = '900101';
const exp = '301231';
const personal = '<'.repeat(14); // no personal number
const MRZ1 = 'P<INDPERSON<<TEST<QUINN'.padEnd(44, '<');
let MRZ2 = `${docNo}${mrzDigit(docNo)}IND${dob}${mrzDigit(dob)}F${exp}${mrzDigit(exp)}${personal}${mrzDigit(personal)}`;
MRZ2 += mrzDigit(MRZ2.slice(0, 10) + MRZ2.slice(13, 20) + MRZ2.slice(21, 43)); // composite check digit
if (MRZ1.length !== 44 || MRZ2.length !== 44) throw new Error('bad MRZ length');
const html = (s) => s.replaceAll('<', '&lt;'); // "<" is MRZ filler, not a tag

// ---- HTML mock-ups ----
const BASE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Liberation Sans', Arial, sans-serif; color: #111; background: #fff; }
  #card { position: relative; overflow: hidden; background: #fffdf5; }
  .abs { position: absolute; white-space: nowrap; }
  .band { position: absolute; left: 0; right: 0; height: 64px; display: flex; align-items: center; padding: 0 30px; font-weight: 700; font-size: 26px; }
  .specimen { position: absolute; left: 0; right: 0; bottom: 0; height: 40px; background: #d33; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 20px; letter-spacing: 3px; }
  .pii { display: inline-block; line-height: 1.2; }
  .label { color: #444; font-size: 22px; }
  .photo { position: absolute; background: #cfd4da; color: #667; display: grid; place-items: center; font-size: 22px; border: 2px solid #99a; }
  .mono { font-family: 'Liberation Mono', 'Courier New', monospace; font-weight: 700; }
`;

function aadhaarFront() {
  return {
    name: 'aadhaar-front', width: 1000, height: 630, format: 'png',
    html: `<div id="card" style="width:1000px;height:630px">
      <div class="band" style="top:0;background:#f4a63a"><span data-keep="header">Government of India</span></div>
      <div class="photo" style="left:40px;top:110px;width:230px;height:290px">PHOTO</div>
      <div class="abs" style="left:310px;top:140px;font-size:40px;font-weight:700"><span class="pii" data-pii="name">Test Person</span></div>
      <div class="abs" style="left:310px;top:215px;font-size:30px"><span data-keep="dob-label">DOB:</span> <span class="pii" data-pii="dob">01/01/1990</span></div>
      <div class="abs" style="left:310px;top:275px;font-size:30px"><span data-keep="gender">Male</span></div>
      <div class="abs" style="left:310px;top:470px;font-size:54px;font-weight:700;letter-spacing:2px"><span class="pii" data-pii="aadhaar">${AADHAAR_SPACED}</span></div>
      <div class="abs" style="left:40px;top:560px;font-size:22px"><span data-keep="footer-text">Aadhaar - SPECIMEN card for software testing</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}
function aadhaarBack() {
  return {
    name: 'aadhaar-back', width: 1000, height: 630, format: 'png',
    html: `<div id="card" style="width:1000px;height:630px">
      <div class="band" style="top:0;background:#f4a63a"><span data-keep="header">Unique Identification Authority of India</span></div>
      <div class="abs label" style="left:40px;top:110px;font-size:30px"><span data-keep="address-label">Address:</span></div>
      <div class="abs" style="left:40px;top:160px;font-size:30px"><span class="pii" data-pii="address">S/O: Test Parent,</span></div>
      <div class="abs" style="left:40px;top:205px;font-size:30px"><span class="pii" data-pii="address">42 Specimen Lane, Sample Nagar,</span></div>
      <div class="abs" style="left:40px;top:250px;font-size:30px"><span class="pii" data-pii="address">Testville, Karnataka - 560001</span></div>
      <div class="abs" style="left:300px;top:470px;font-size:54px;font-weight:700;letter-spacing:2px"><span class="pii" data-pii="aadhaar">${AADHAAR_SPACED}</span></div>
      <div class="abs" style="left:40px;top:560px;font-size:22px"><span data-keep="footer-text">Aadhaar is a proof of identity (SPECIMEN)</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}
function panCard() {
  return {
    name: 'pan', width: 1000, height: 630, format: 'jpeg',
    html: `<div id="card" style="width:1000px;height:630px;background:#eef4fb">
      <div class="band" style="top:0;background:#3a78c4;color:#fff"><span data-keep="header">INCOME TAX DEPARTMENT &nbsp; GOVT. OF INDIA</span></div>
      <div class="abs" style="left:40px;top:90px;font-size:26px"><span data-keep="title">Permanent Account Number Card</span></div>
      <div class="abs" style="left:40px;top:140px;font-size:50px;font-weight:700;letter-spacing:4px"><span class="pii" data-pii="pan">${PAN}</span></div>
      <div class="abs label" style="left:40px;top:240px"><span data-keep="l1">Name</span></div>
      <div class="abs" style="left:40px;top:275px;font-size:34px;font-weight:700"><span class="pii" data-pii="name">TEST PERSON</span></div>
      <div class="abs label" style="left:40px;top:340px"><span data-keep="l2">Father's Name</span></div>
      <div class="abs" style="left:40px;top:375px;font-size:34px;font-weight:700"><span class="pii" data-pii="name">TEST PARENT</span></div>
      <div class="abs label" style="left:40px;top:440px"><span data-keep="l3">Date of Birth</span></div>
      <div class="abs" style="left:40px;top:475px;font-size:34px;font-weight:700"><span class="pii" data-pii="dob">01/01/1990</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}
function passportPage() {
  return {
    name: 'passport', width: 1000, height: 760, format: 'png',
    html: `<div id="card" style="width:1000px;height:760px;background:#f3f1e6">
      <div class="band" style="top:0;background:#27527a;color:#fff"><span data-keep="header">Republic of India - Passport (SPECIMEN)</span></div>
      <div class="abs" style="left:40px;top:90px;font-size:26px"><span data-keep="type">Type P &nbsp;&nbsp; Country Code IND &nbsp;&nbsp; Passport No.</span> <span class="pii" data-pii="passport">${PASSPORT_NO}</span></div>
      <div class="abs label" style="left:40px;top:150px"><span data-keep="l1">Surname</span></div>
      <div class="abs" style="left:40px;top:182px;font-size:34px;font-weight:700"><span class="pii" data-pii="name">PERSON</span></div>
      <div class="abs label" style="left:40px;top:240px"><span data-keep="l2">Given Name(s)</span></div>
      <div class="abs" style="left:40px;top:272px;font-size:34px;font-weight:700"><span class="pii" data-pii="name">TEST QUINN</span></div>
      <div class="abs" style="left:40px;top:345px;font-size:26px"><span data-keep="l3">Date of Birth</span> <span class="pii" data-pii="dob">01/01/1990</span></div>
      <div class="abs" style="left:40px;top:395px;font-size:26px"><span data-keep="nationality">Nationality INDIAN</span></div>
      <div class="abs mono" style="left:30px;top:560px;font-size:30px;letter-spacing:0"><span class="pii" data-pii="passport">${html(MRZ1)}</span></div>
      <div class="abs mono" style="left:30px;top:610px;font-size:30px;letter-spacing:0"><span class="pii" data-pii="passport">${html(MRZ2)}</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}
function ssnForm() {
  return {
    name: 'ssn-form', width: 900, height: 600, format: 'webp',
    html: `<div id="card" style="width:900px;height:600px;background:#fff">
      <div class="band" style="top:0;background:#dde3ea"><span data-keep="header">SAMPLE EMPLOYEE FORM (SPECIMEN)</span></div>
      <div class="abs" style="left:40px;top:100px;font-size:30px"><span data-keep="l1">Full Name:</span> <span class="pii" data-pii="name">Test Person</span></div>
      <div class="abs" style="left:40px;top:160px;font-size:30px"><span data-keep="l2">SSN:</span> <span class="pii" data-pii="ssn">${SSN}</span></div>
      <div class="abs" style="left:40px;top:220px;font-size:30px"><span data-keep="l3">Date of Birth:</span> <span class="pii" data-pii="dob">01/01/1990</span></div>
      <div class="abs" style="left:40px;top:280px;font-size:30px"><span data-keep="l4">Phone:</span> <span class="pii" data-pii="phone">(212) 555-0147</span></div>
      <div class="abs" style="left:40px;top:340px;font-size:30px"><span data-keep="l5">Email:</span> <span class="pii" data-pii="email">test.person@example.com</span></div>
      <div class="abs" style="left:40px;top:400px;font-size:30px"><span data-keep="l6">Address:</span> <span class="pii" data-pii="address">42 Specimen Lane</span></div>
      <div class="abs" style="left:150px;top:445px;font-size:30px"><span class="pii" data-pii="address">Sampletown, NY 10001</span></div>
      <div class="specimen">SPECIMEN - NOT A REAL DOCUMENT</div>
    </div>`,
  };
}

const cards = [aadhaarFront(), aadhaarBack(), panCard(), passportPage(), ssnForm()];

async function renderCard(browser, card, { scale = 2, format = card.format } = {}) {
  const page = await browser.newPage({ viewport: { width: card.width, height: card.height }, deviceScaleFactor: scale });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${BASE_CSS}</style>${card.html}`);
  await page.evaluate(() => document.fonts.ready);
  const regions = await page.evaluate(() => {
    const card = document.getElementById('card').getBoundingClientRect();
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x - card.x, y: r.y - card.y, w: r.width, h: r.height };
    };
    return {
      pii: [...document.querySelectorAll('[data-pii]')].map((el) => ({ category: el.dataset.pii, text: el.textContent, bbox: rect(el) })),
      keep: [...document.querySelectorAll('[data-keep]')].map((el) => ({ label: el.dataset.keep, bbox: rect(el) })),
    };
  });
  const png = await page.locator('#card').screenshot({ type: format === 'jpeg' ? 'jpeg' : 'png', ...(format === 'jpeg' ? { quality: 90 } : {}) });
  let bytes = png;
  if (format === 'webp') {
    const b64 = await page.evaluate(async (b64png) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      c.getContext('2d').drawImage(img, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.95));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (const b of buf) s += String.fromCharCode(b);
      return btoa(s);
    }, png.toString('base64'));
    bytes = Buffer.from(b64, 'base64');
  }
  await page.close();
  return { bytes, regions, scale };
}

const scaleBox = (b, k) => ({ x: Math.round(b.x * k), y: Math.round(b.y * k), w: Math.round(b.w * k), h: Math.round(b.h * k) });
const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXT = { png: 'png', jpeg: 'jpg', webp: 'webp' };

function writeSidecar(name, data) {
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(data, null, 2) + '\n');
}

const browser = await chromium.launch();

for (const card of cards) {
  const { bytes, regions, scale } = await renderCard(browser, card);
  const file = `${card.name}.${EXT[card.format]}`;
  fs.writeFileSync(path.join(out, file), bytes);
  writeSidecar(card.name, {
    file,
    kind: 'image',
    mime: MIME[card.format],
    width: card.width * scale,
    height: card.height * scale,
    note: 'Synthetic specimen. Boxes are in image pixels. "pii" regions must end up masked; "keep" regions must stay readable.',
    pii: regions.pii.map((r) => ({ ...r, bbox: scaleBox(r.bbox, scale) })),
    keep: regions.keep.map((r) => ({ ...r, bbox: scaleBox(r.bbox, scale) })),
    numbers: { aadhaar: AADHAAR, pan: PAN, passport: PASSPORT_NO, ssn: SSN, mrz: [MRZ1, MRZ2] },
  });
}

// ---- digital-text PDF: a payslip with a text layer ----
{
  const doc = await PDFDocument.create();
  doc.setTitle('Payslip SPECIMEN (source title that must not survive masking)');
  doc.setAuthor('Source Author');
  doc.setSubject('Source subject');
  doc.setKeywords(['source-keyword']);
  const page = doc.addPage([595, 842]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const H = 842;
  const pii = [];
  const keep = [];
  const text = (s, x, yTop, size, font = regular) => {
    page.drawText(s, { x, y: H - yTop - size, size, font, color: rgb(0.05, 0.05, 0.05) });
    return { x, y: yTop, w: font.widthOfTextAtSize(s, size), h: size };
  };
  const field = (label, value, yTop, category) => {
    const l = text(label, 50, yTop, 12, bold);
    const v = text(value, 50 + l.w + 8, yTop, 12);
    pii.push({ category, text: value, bbox: v });
    return v;
  };
  keep.push({ label: 'title', bbox: text('ACME SAMPLE PAYSLIP - SPECIMEN', 50, 50, 20, bold) });
  keep.push({ label: 'period', bbox: text('Pay period: January 2026', 50, 85, 12) });
  field('Employee Name:', 'Test Person', 120, 'name');
  keep.push({ label: 'empid', bbox: text('Employee ID: EMP-0042', 50, 145, 12) });
  field('PAN:', PAN, 170, 'pan');
  field('Mobile:', '+91 98765 43210', 195, 'phone');
  field('Email:', 'test.person@example.com', 220, 'email');
  const a1 = text('Address:', 50, 245, 12, bold);
  const a1v = text('42 Specimen Lane, Sample Nagar', 50 + a1.w + 8, 245, 12);
  const a2v = text('Testville, Karnataka 560001', 50 + a1.w + 8, 262, 12);
  pii.push({ category: 'address', text: '42 Specimen Lane, Sample Nagar', bbox: a1v }, { category: 'address', text: 'Testville, Karnataka 560001', bbox: a2v });
  keep.push({ label: 'earnings', bbox: text('Basic 50,000.00      HRA 20,000.00      Total earnings 70,000.00', 50, 320, 12) });
  keep.push({ label: 'footer', bbox: text('This is a computer generated specimen payslip for software testing.', 50, 780, 10) });
  fs.writeFileSync(path.join(out, 'payslip.pdf'), await doc.save());
  writeSidecar('payslip', { file: 'payslip.pdf', kind: 'pdf', mime: 'application/pdf', pages: 1, pageSizePt: [595, 842], note: 'Boxes are in PDF points, origin top-left.', sourceMetadata: { title: 'Payslip SPECIMEN (source title that must not survive masking)', author: 'Source Author' }, pii: pii.map((r) => ({ ...r, page: 0 })), keep: keep.map((r) => ({ ...r, page: 0 })) });
}

// ---- password-protected copy of the payslip (needs Ghostscript; skipped when it is not installed) ----
try {
  execFileSync('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-sUserPassword=specimen', '-sOwnerPassword=specimen-owner', '-dEncryptionR=3', '-dKeyLength=128', `-sOutputFile=${path.join(out, 'password-payslip.pdf')}`, path.join(out, 'payslip.pdf')], { stdio: 'ignore' });
  const base = JSON.parse(fs.readFileSync(path.join(out, 'payslip.json'), 'utf8'));
  writeSidecar('password-payslip', { ...base, file: 'password-payslip.pdf', password: 'specimen', note: 'Same content as payslip.pdf, encrypted with the user password "specimen" (made with Ghostscript).' });
} catch {
  console.warn('Ghostscript not found: password-payslip.pdf was not regenerated (the committed copy stays).');
}

// ---- "scanned" PDF: a picture of the Aadhaar mock-up on an A4 page, no text layer ----
{
  const card = aadhaarFront();
  const { bytes, regions } = await renderCard(browser, card, { scale: 1.5, format: 'jpeg' });
  const doc = await PDFDocument.create();
  doc.setTitle('Scanned specimen (source title)');
  const img = await doc.embedJpg(bytes);
  const page = doc.addPage([595, 842]);
  const w = 480;
  const k = w / card.width; // points per CSS pixel
  const x0 = (595 - w) / 2;
  const y0 = 60;
  page.drawImage(img, { x: x0, y: 842 - y0 - card.height * k, width: w, height: card.height * k });
  fs.writeFileSync(path.join(out, 'scanned-aadhaar.pdf'), await doc.save());
  const map = (b) => ({ x: x0 + b.x * k, y: y0 + b.y * k, w: b.w * k, h: b.h * k });
  writeSidecar('scanned-aadhaar', {
    file: 'scanned-aadhaar.pdf',
    kind: 'pdf',
    mime: 'application/pdf',
    pages: 1,
    pageSizePt: [595, 842],
    imagePixels: [img.width, img.height],
    effectiveDpi: Math.round(img.width / (w / 72)),
    note: 'Boxes are in PDF points, origin top-left.',
    pii: regions.pii.map((r) => ({ ...r, page: 0, bbox: map(r.bbox) })),
    keep: regions.keep.map((r) => ({ ...r, page: 0, bbox: map(r.bbox) })),
    numbers: { aadhaar: AADHAAR },
  });
}

await browser.close();
console.log('fixtures written to', out, fs.readdirSync(out).join(', '));
