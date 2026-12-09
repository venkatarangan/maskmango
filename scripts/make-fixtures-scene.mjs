// Generates the Phase 3.5 photo fixture in tests/fixtures: a drawn street scene (3.8 megapixels, colourful and
// textured so that it classifies as a photo) with several faces (the public-domain Mona Lisa on posters, at
// different sizes), a car with an invented number plate, and a shop board with a small invented phone number.
// Nothing here is real: the plate "MH 14 ZZ 4821" and the phone "98765 43210" are made up, the only photograph is
// the Mona Lisa (tests/fixtures/sources/README.md).
//
//   npm run fixtures:scene     (needs Chromium: npx playwright install chromium)
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'tests/fixtures');
const photo = `data:image/jpeg;base64,${fs.readFileSync(path.join(root, 'tests/fixtures/sources/mona-lisa-960.jpg')).toString('base64')}`;

const W = 1200;
const H = 800;
const SCALE = 2.2; // 2640 x 1760 = 4.6 megapixels, a camera-sized picture

// A poster is a 230 x 290 head-and-shoulders crop of the painting, scaled by k.
const poster = (id, left, top, k, tilt = 0) =>
  `<div class="poster" data-pii="face" id="${id}" style="left:${left}px;top:${top}px;width:${230 * k}px;height:${290 * k}px;background-size:${295 * k}px auto;background-position:${-62 * k}px ${-52 * k}px;transform:rotate(${tilt}deg)"></div>`;

const html = `
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Liberation Sans', Arial, sans-serif; }
  #scene { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: linear-gradient(#7fb6e8 0%, #cfe6f7 38%, #e8d9bf 38%); }
  .abs { position: absolute; }
  .bld { position: absolute; bottom: 330px; background-image: linear-gradient(rgba(255,255,255,.35), rgba(0,0,0,.25)); background-blend-mode: normal; }
  .win { position: absolute; width: 26px; height: 34px; background: #e9f1f7; border: 3px solid #5a4a3a; }
  .road { position: absolute; left: 0; right: 0; bottom: 0; height: 330px; background: linear-gradient(#8f8a80, #5f5953 60%, #7a6f64); }
  .poster { position: absolute; background-image: url(${photo}); background-repeat: no-repeat; border: 4px solid #3b2d22; background-color: #cfd4da; box-shadow: 3px 3px 6px #0006; }
  .board { position: absolute; background: #12306b; color: #fff; padding: 10px 14px; border: 5px solid #d9a21b; }
  .plate { position: absolute; background: #f7f7f2; border: 3px solid #111; border-radius: 6px; color: #111; font-weight: 700; white-space: nowrap; display: flex; align-items: center; justify-content: center; letter-spacing: 2px; }
  svg.tex { position: absolute; inset: 0; width: 100%; height: 100%; mix-blend-mode: overlay; opacity: .7; }
</style>
<div id="scene">
  <div class="bld" style="left:0;width:330px;height:440px;background:#c9885a"></div>
  <div class="bld" style="left:330px;width:280px;height:360px;background:#d8c7a0"></div>
  <div class="bld" style="left:610px;width:330px;height:480px;background:#9fb3c8"></div>
  <div class="bld" style="left:940px;width:260px;height:400px;background:#d2a0a8"></div>
  ${[0, 1, 2, 3].map((r) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((c) => `<div class="win" style="left:${30 + c * 96}px;top:${50 + r * 62}px"></div>`).join('')).join('')}
  ${poster('p1', 60, 190, 0.78)}
  ${poster('p2', 400, 130, 0.45, -3)}
  ${poster('p3', 1030, 215, 0.3, 2)}
  <div class="board abs" id="board" style="left:640px;top:215px;width:300px;height:84px">
    <div data-keep="shop" style="white-space:nowrap;font-size:24px;font-weight:700;letter-spacing:1px">SPECIMEN STORES</div>
    <div data-pii="phone" id="phone" style="font-size:9px;margin-top:6px;letter-spacing:.5px;display:inline-block">Call 98765 43210</div>
  </div>
  <div class="road"></div>
  <!-- the car, seen from behind -->
  <div class="abs" style="left:420px;top:470px;width:420px;height:150px;background:#b3231d;border-radius:34px 34px 14px 14px"></div>
  <div class="abs" style="left:468px;top:410px;width:324px;height:90px;background:#8f1b16;border-radius:34px 34px 0 0"></div>
  <div class="abs" style="left:490px;top:424px;width:280px;height:62px;background:#2c3947;border-radius:22px 22px 0 0"></div>
  <div class="abs" style="left:410px;top:560px;width:440px;height:46px;background:#22262b;border-radius:8px"></div>
  <div class="plate" id="plate" data-pii="vehicle_plate" style="left:546px;top:526px;width:168px;height:42px;font-size:21px">MH 14 ZZ 4821</div>
  <div class="abs" style="left:430px;top:520px;width:36px;height:22px;background:#ff5b4f;border-radius:4px"></div>
  <div class="abs" style="left:794px;top:520px;width:36px;height:22px;background:#ff5b4f;border-radius:4px"></div>
  <div class="abs" style="left:462px;top:596px;width:84px;height:84px;background:#111;border-radius:50%;border:12px solid #333"></div>
  <div class="abs" style="left:714px;top:596px;width:84px;height:84px;background:#111;border-radius:50%;border:12px solid #333"></div>
  <svg class="tex" xmlns="http://www.w3.org/2000/svg"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="7"/><feColorMatrix values="1.4 0 0 0 -.15  0 1.4 0 0 -.15  0 0 1.4 0 -.15  0 0 0 .9 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>
</div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
await page.setContent(`<!doctype html><meta charset="utf-8">${html}`);
await page.evaluate(() => Promise.all([...document.querySelectorAll('.poster')].map(() => document.fonts.ready)));
await page.waitForTimeout(300);
const regions = await page.evaluate(() => {
  const c = document.getElementById('scene').getBoundingClientRect();
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x - c.x, y: r.y - c.y, w: r.width, h: r.height };
  };
  return {
    pii: [...document.querySelectorAll('[data-pii]')].map((el) => ({ category: el.dataset.pii, text: el.dataset.pii === 'face' ? '' : el.textContent, bbox: rect(el) })),
    keep: [...document.querySelectorAll('[data-keep]')].map((el) => ({ label: el.dataset.keep, bbox: rect(el) })),
  };
});
const bytes = await page.locator('#scene').screenshot({ type: 'jpeg', quality: 88 });
await browser.close();
// The face is the head in the upper middle of each poster, not the whole poster.
const head = (b) => ({ x: b.x + b.w * 0.25, y: b.y + b.h * 0.14, w: b.w * 0.36, h: b.h * 0.3 });
const k = (b) => ({ x: Math.round(b.x * SCALE), y: Math.round(b.y * SCALE), w: Math.round(b.w * SCALE), h: Math.round(b.h * SCALE) });
fs.writeFileSync(path.join(out, 'street-scene.jpg'), bytes);
fs.writeFileSync(
  path.join(out, 'street-scene.json'),
  JSON.stringify(
    {
      file: 'street-scene.jpg',
      kind: 'image',
      mime: 'image/jpeg',
      width: W * SCALE,
      height: H * SCALE,
      note: 'Drawn street scene, not a photograph. Boxes are in image pixels. Faces are the public-domain Mona Lisa (the box is the head, not the poster); the number plate and the phone number are invented.',
      pii: regions.pii.map((r) => ({ ...r, bbox: k(r.category === 'face' ? head(r.bbox) : r.bbox) })),
      keep: regions.keep.map((r) => ({ ...r, bbox: k(r.bbox) })),
    },
    null,
    2,
  ) + '\n',
);
console.log('scene fixture written to', out);
