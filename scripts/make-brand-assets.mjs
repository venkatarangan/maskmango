// Generates the favicon, Apple touch icon and PWA icons from public/brand/mangoidiots-logo.png.
// Run with `npm run brand` after changing the logo (needs Playwright's Chromium).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const logo = fs.readFileSync(path.join(root, 'public/brand/mangoidiots-logo.png')).toString('base64');
const logoUrl = `data:image/png;base64,${logo}`;
fs.mkdirSync(path.join(root, 'public/icons'), { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');

/**
 * Draws the logo onto a square of `size`, with `pad` (fraction of size) around it. Transparent unless `bg` is given:
 * iOS paints transparent pixels black, and a maskable icon must fill the whole shape the launcher crops.
 */
async function icon(size, pad, bg = null) {
  const b64 = await page.evaluate(
    async ({ logoUrl, size, pad, bg }) => {
      const img = new Image();
      img.src = logoUrl;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d');
      if (bg) {
        g.fillStyle = bg;
        g.fillRect(0, 0, size, size);
      }
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      const inner = size * (1 - 2 * pad);
      g.drawImage(img, size * pad, size * pad, inner, inner);
      return c.toDataURL('image/png').split(',')[1];
    },
    { logoUrl, size, pad, bg },
  );
  return Buffer.from(b64, 'base64');
}

const out = (rel, buf) => {
  fs.writeFileSync(path.join(root, rel), buf);
  console.log(`${rel.padEnd(36)} ${(buf.length / 1024).toFixed(1)} KB`);
};
out('public/favicon.png', await icon(48, 0));
out('public/icons/apple-touch-icon.png', await icon(180, 0.06, '#ffffff'));
out('public/icons/icon-192.png', await icon(192, 0));
out('public/icons/icon-512.png', await icon(512, 0));
// Maskable icons must keep the artwork inside the central 80% safe zone.
out('public/icons/icon-maskable-512.png', await icon(512, 0.14, '#ffffff'));

await browser.close();
