// Takes the README screenshots from a production build, using the synthetic test fixtures only
// (tests/fixtures: "Test Person", invented numbers, every document marked SPECIMEN). Never point it at real files.
//
//   npm run build && npm run screenshots   [-- --out <dir>]
//
// Writes PNGs to screenshots/ (or --out). If ImageMagick is installed they are palette-optimised
// (a few hundred KB at most each); without it they are left as Playwright wrote them.
import { chromium } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outArg = process.argv.indexOf('--out');
const out = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(root, 'screenshots');
const fx = (f) => path.join(root, 'tests/fixtures', f);
const PORT = 4175;
const base = `http://localhost:${PORT}`;
fs.mkdirSync(out, { recursive: true });

if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('No build found: run `npm run build` first.');
  process.exit(1);
}

// A six-page copy of the payslip, only so that "Reading page 3 of 6" shows on the progress screen.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maskmango-shots-'));
const multi = path.join(tmp, 'payslip.pdf');
{
  const src = await PDFDocument.load(fs.readFileSync(fx('payslip.pdf')));
  const doc = await PDFDocument.create();
  for (const p of await doc.copyPages(src, Array(6).fill(0))) doc.addPage(p);
  fs.writeFileSync(multi, await doc.save());
}

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe', detached: true });
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => d.toString().includes(String(PORT)) && resolve());
  server.on('exit', () => reject(new Error('vite preview exited')));
  setTimeout(() => reject(new Error('vite preview did not start')), 30_000);
});

const written = [];
const shot = async (page, name, opts = {}) => {
  const file = path.join(out, name);
  await page.screenshot({ path: file, ...opts });
  written.push(file);
};
// The app bar is sticky; in full-page shots it would show up half way down.
const unstick = (page) => page.addStyleTag({ content: '.appbar{position:static !important}' });
const done = (page) => page.getByRole('button', { name: /^Download/ }).waitFor({ timeout: 90_000 });

const browser = await chromium.launch();
try {
  const desktop = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, colorScheme: 'light' };

  // ---- Desktop, light ----
  {
    const ctx = await browser.newContext(desktop);
    const page = await ctx.newPage();
    const problems = [];
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('pageerror', (e) => problems.push(String(e)));

    await page.goto(base + '/');
    await page.getByRole('heading', { name: 'Drop a photo or PDF here' }).waitFor();
    await shot(page, '01-home.png');

    // Progress: slow the CPU so the reading stage lasts long enough to catch.
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    await page.locator('input[type=file]').first().setInputFiles(multi);
    await page.getByTestId('progress-message').filter({ hasText: /Reading page [3-6] of 6/ }).waitFor({ timeout: 60_000 });
    await shot(page, '02-processing.png', { clip: { x: 0, y: 0, width: 1280, height: 300 } });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('heading', { name: 'Drop a photo or PDF here' }).waitFor();

    // The result for the single-page payslip.
    await page.locator('input[type=file]').first().setInputFiles(fx('payslip.pdf'));
    await done(page);
    await page.getByTestId('page-canvas').waitFor();
    await page.waitForTimeout(600);
    await unstick(page);
    await shot(page, '03-result.png', { fullPage: true });

    // Edit mode with one mask shown (tap it) and one drawn by hand.
    await page.getByTestId('edit-toggle').click();
    const sidecar = JSON.parse(fs.readFileSync(fx('payslip.json'), 'utf8'));
    const canvas = await page.getByTestId('page-canvas').boundingBox();
    const at = (b) => ({ x: canvas.x + ((b.x + b.w / 2) / sidecar.pageSizePt[0]) * canvas.width, y: canvas.y + ((b.y + b.h / 2) / sidecar.pageSizePt[1]) * canvas.height });
    const email = sidecar.pii.find((r) => r.category === 'email');
    const p = at(email.bbox);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(400);
    await page.locator('.edit-hint').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot(page, '04-edit.png', { fullPage: true });
    await page.mouse.click(p.x, p.y); // mask it again, so the Double-check below has nothing to report
    await page.getByTestId('edit-toggle').click();

    // Page text beside the preview, with labels on the masks.
    await page.getByTestId('text-toggle').click();
    await page.getByRole('button', { name: 'Labels', exact: true }).click();
    await page.getByRole('button', { name: 'Label all masks' }).click();
    await page.getByTestId('text-panel').getByRole('button', { name: 'Text', exact: true }).click();
    await page.waitForTimeout(800);
    // a taller window, not a full-page shot: the pinned buttons then sit at the bottom, clear of the panel
    await page.setViewportSize({ width: 1280, height: 1240 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
    await shot(page, '09-page-text.png');
    await page.setViewportSize(desktop.viewport);
    await page.getByRole('button', { name: 'Labels', exact: true }).click();
    await page.getByRole('button', { name: 'Remove labels' }).click();
    await page.getByTestId('text-toggle').click();

    // Double-check.
    await page.getByRole('button', { name: 'Double-check' }).click();
    await page.locator('[data-testid=verify][data-status=done]').waitFor({ timeout: 90_000 });
    await page.getByTestId('verify').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot(page, '05-double-check.png', { fullPage: true });

    // An ID image (synthetic Aadhaar-style card with a QR code and a photo).
    await page.getByRole('button', { name: 'Start over' }).click();
    await page.locator('input[type=file]').first().setInputFiles(fx('aadhaar-qr-front.png'));
    await done(page);
    await unstick(page);
    await page.getByTestId('page-canvas').waitFor();
    await page.waitForTimeout(800);
    await shot(page, '06-result-id.png', { fullPage: true });

    console.log(`desktop: console errors: ${problems.length ? problems.join(' | ') : 'none'}`);
    await ctx.close();
  }

  // ---- Phone ----
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const page = await ctx.newPage();
    await page.goto(base + '/');
    await page.locator('input[type=file]').first().setInputFiles(fx('payslip.pdf'));
    await done(page);
    await page.getByTestId('page-canvas').waitFor();
    await page.waitForTimeout(600);
    await shot(page, '07-phone-result.png');
    await ctx.close();
  }

  // ---- Dark ----
  {
    const ctx = await browser.newContext({ ...desktop, colorScheme: 'dark' });
    const page = await ctx.newPage();
    await page.goto(base + '/');
    await page.locator('input[type=file]').first().setInputFiles(fx('payslip.pdf'));
    await done(page);
    await page.getByTestId('page-canvas').waitFor();
    await page.waitForTimeout(600);
    await unstick(page);
    await shot(page, '08-result-dark.png', { fullPage: true });
    await ctx.close();
  }
} finally {
  await browser.close();
  try {
    process.kill(-server.pid); // only the preview server this script started
  } catch {}
  fs.rmSync(tmp, { recursive: true, force: true });
}

// Optimise: 8-bit palette PNGs are about a quarter of the size and look the same for UI screenshots.
const magick = spawnSync('magick', ['-version']).status === 0 ? 'magick' : spawnSync('convert', ['-version']).status === 0 ? 'convert' : null;
for (const file of written) {
  const before = fs.statSync(file).size;
  if (magick) spawnSync(magick, [file, '-strip', '-dither', 'None', '-colors', '192', '-define', 'png:compression-level=9', `PNG8:${file}`]);
  console.log(`${path.relative(root, file)}  ${(before / 1024).toFixed(0)} KB -> ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}
