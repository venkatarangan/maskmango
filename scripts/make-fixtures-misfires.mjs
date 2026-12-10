// Generates the "pages that are NOT ID documents" fixtures in tests/fixtures/misfires (v0.5.2): a survey, a claim sheet,
// a clinic form, an order page, a payslip, a delivery label, a ruled table of numbers, and a passport-like page whose
// names look like its header words. Everything is invented. The e2e test (tests/e2e/misfires.spec.ts) checks that none
// of them is mistaken for an ID card (no Aadhaar number, no QR code, no title masked as a name) while the personal data
// they really hold is still masked.
//
//   npm run fixtures:misfires     (needs Chromium: npx playwright install chromium)
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = path.resolve(import.meta.dirname, '../tests/fixtures/misfires');
fs.mkdirSync(out, { recursive: true });

// 12-digit references whose Verhoeff check digit is wrong (the normal case for order and tracking numbers)
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const INV = [0,4,3,2,1,5,6,7,8,9];
const verhoeffCheck = (body) => { let c = 0; [...body].reverse().forEach((ch, i) => (c = D[c][P[(i + 1) % 8][Number(ch)]])); return INV[c]; };
const badRef = (body11) => body11 + String((verhoeffCheck(body11) + 3) % 10);
const spaced = (d) => `${d.slice(0, 4)} ${d.slice(4, 8)} ${d.slice(8)}`;
const REF1 = badRef('48291537601');
const REF2 = badRef('73920184562');

const mrzDigit = (field) => [...field].reduce((s, ch, i) => s + (/\d/.test(ch) ? Number(ch) : ch === '<' ? 0 : ch.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10;
const docNo = 'K9876543<';
const dob = '850214';
const exp = '300101';
const personal = '<'.repeat(14);
const MRZ1 = 'P<INDBARTH<<INDIRA'.padEnd(44, '<');
let MRZ2 = `${docNo}${mrzDigit(docNo)}IND${dob}${mrzDigit(dob)}F${exp}${mrzDigit(exp)}${personal}${mrzDigit(personal)}`;
MRZ2 += mrzDigit(MRZ2.slice(0, 10) + MRZ2.slice(13, 20) + MRZ2.slice(21, 43));
const html = (s) => s.replaceAll('<', '&lt;');

const CSS = `* { box-sizing: border-box; } body { margin: 0; font-family: 'Liberation Sans', Arial, sans-serif; color: #111; background: #fff; }
  #page { position: relative; background: #fff; padding: 50px 60px; font-size: 24px; line-height: 1.7; }
  h1 { font-size: 34px; margin: 0 0 20px; } .mono { font-family: 'Liberation Mono', 'Courier New', monospace; font-weight: 700; font-size: 29px; }
  .tag { position: absolute; right: 30px; top: 18px; font-size: 16px; color: #a33; }
  table { border-collapse: collapse; font-size: 22px; } td { border: 2px solid #111; padding: 4px 14px; width: 150px; }`;

const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
let seed = 5;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const pages = [
  {
    name: 'survey', width: 1000, height: 640, allow: [],
    body: `<h1 data-keep="title">Customer Satisfaction Survey</h1>
      <div data-keep="gender">Gender: Male</div><div data-keep="date">Survey date: 12/03/2024</div>
      <div data-keep="order">Order ref ${REF1}</div><div data-keep="q">How would you rate our delivery service today?</div>`,
  },
  {
    name: 'claim', width: 1000, height: 640, allow: [],
    body: `<h1 data-keep="title">Medical Claim Sheet</h1>
      <div data-keep="dos">DOS: 12/03/2024</div><div data-keep="sex">Sex: M</div>
      <div data-keep="claim">Claim no ${spaced(REF2)}</div><div data-keep="provider">Provider: Test Clinic, Sample Nagar</div>`,
  },
  {
    name: 'clinic', width: 1000, height: 700, allow: ['dob'],
    body: `<h1 data-keep="title">Sunrise Family Clinic</h1><div data-keep="form">Patient Registration Form</div>
      <div><span data-keep="dob-label">Date of Birth:</span> <span data-pii="dob">01/01/1990</span></div>
      <div data-keep="gender">Gender: Male</div><div data-keep="visit">Visit on 14/05/2024</div>
      <div data-keep="appt">Appointment ${spaced(REF1)}</div>`,
  },
  {
    name: 'order', width: 1000, height: 700, allow: [],
    body: `<h1 data-keep="title">Order Confirmation</h1><div data-keep="placed">Placed on 02/02/2024</div>
      <div data-keep="fit">Gender: Unisex fit</div><div data-keep="number">Order number ${REF1}</div>
      <div data-keep="tracking">Tracking ${REF2}</div><div data-keep="delivery">Delivery 05/02/2024</div><div data-keep="thanks">Thank you for shopping</div>`,
  },
  {
    name: 'payslip', width: 1000, height: 1250, allow: ['pan'],
    body: `<h1 data-keep="title">Acme Test Industries - Payslip</h1>
      <div data-keep="period">Payslip for March 2024</div><div data-keep="code">Employee code E1042</div>
      <div><span data-keep="pan-label">Employee PAN:</span> <span data-pii="pan">ABCPE1234F</span></div>
      <div data-keep="dept">Department: Finance</div><div data-keep="basic">Basic pay 40,000 &nbsp; HRA 16,000 &nbsp; Gross 65,000</div>
      <div data-keep="pf">Provident fund 4,800 &nbsp; Professional tax 200</div><div data-keep="tax">Income Tax deducted at source 5,200</div>
      <div data-keep="net">Net pay 54,800</div><div data-keep="paydate-label">Pay date</div><div data-keep="paydate">31/03/2024</div>
      <div data-keep="gen-label">Generated on</div><div data-keep="gen">01/04/2024</div>
      <div data-keep="note1">This is a computer generated payslip</div><div data-keep="note2">Please contact HR for queries</div>
      <div data-keep="office">Registered office: 1 Test Road, Testville</div><div data-keep="act">Income Tax Act section 192 applies</div>
      <div data-keep="decl">Declaration status: submitted</div><div data-keep="page">Page 1 of 1</div><div data-keep="conf">Confidential</div>`,
  },
  {
    name: 'delivery', width: 1000, height: 640, allow: ['address', 'name'],
    body: `<h1 data-keep="title">Deliver to</h1>
      <div>C/O Test Receiver,</div><div>12 Fake Street, Sample Nagar</div><div>Testville - 560001</div>
      <div data-keep="tracking">Tracking no ${REF1}</div><div data-keep="care">Handle with care</div>`,
  },
  {
    name: 'table', width: 1240, height: 1480, allow: [],
    body: `<table>${rows(36, () => `<tr>${rows(7, () => `<td>${String(1000 + Math.floor(rnd() * 98999))}</td>`)}</tr>`)}</table>`,
  },
  {
    name: 'passport-names', width: 1000, height: 1000, allow: ['name', 'passport', 'dob'],
    body: `<h1 data-keep="title">REPUBLIC OF INDIA</h1><div data-keep="doc">Passport &nbsp; Type P &nbsp; Country Code IND</div>
      <div data-keep="l-surname">Surname</div><div data-pii="name">BARTH</div>
      <div data-keep="l-given">Given Name(s)</div><div data-pii="name">INDIRA</div>
      <div data-keep="l-nat">Nationality</div><div data-keep="nat">INDIAN</div>
      <div data-keep="l-dob">Date of Birth</div><div data-pii="dob">14/02/1985</div>
      <div data-keep="l-pob">Place of Birth</div><div data-keep="pob">TESTVILLE, INDIA</div>
      <div data-keep="l-auth">Issuing Authority</div><div data-keep="auth">REGIONAL PASSPORT OFFICE</div>
      <div class="mono" style="margin-top:40px;font-size:27px" data-pii="passport">${html(MRZ1)}</div><div class="mono" style="font-size:27px" data-pii="passport">${html(MRZ2)}</div>`,
  },
];

const browser = await chromium.launch();
for (const p of pages) {
  const page = await browser.newPage({ viewport: { width: p.width, height: p.height }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${CSS}</style><div id="page" style="width:${p.width}px;min-height:${p.height}px"><span class="tag">SPECIMEN</span>${p.body}</div>`);
  await page.evaluate(() => document.fonts.ready);
  const regions = await page.evaluate(() => {
    const root = document.getElementById('page').getBoundingClientRect();
    const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x - root.x, y: r.y - root.y, w: r.width, h: r.height }; };
    // the element's text, not its whole row: a block-level div spans the page, the keep box is the line of text
    const textBox = (el) => { const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(); return { x: r.x - root.x, y: r.y - root.y, w: r.width, h: r.height }; };
    return {
      pii: [...document.querySelectorAll('[data-pii]')].map((el) => ({ category: el.dataset.pii, text: el.textContent, bbox: textBox(el) })),
      keep: [...document.querySelectorAll('[data-keep]')].map((el) => ({ label: el.dataset.keep, bbox: textBox(el) })),
      size: rect(document.getElementById('page')),
    };
  });
  const png = await page.locator('#page').screenshot({ type: 'png' });
  fs.writeFileSync(path.join(out, `${p.name}.png`), png);
  const r = (b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
  fs.writeFileSync(
    path.join(out, `${p.name}.json`),
    JSON.stringify({ file: `${p.name}.png`, kind: 'image', mime: 'image/png', width: Math.round(regions.size.w), height: Math.round(regions.size.h), note: 'Synthetic page that is NOT an ID. "allow" lists the categories that may be masked (real personal data on it); anything else masked is a misfire. "keep" regions must stay readable.', allow: p.allow, pii: regions.pii.map((x) => ({ ...x, bbox: r(x.bbox) })), keep: regions.keep.map((x) => ({ ...x, bbox: r(x.bbox) })) }, null, 2) + '\n',
  );
  await page.close();
}
await browser.close();
console.log('misfire fixtures written to', out);
