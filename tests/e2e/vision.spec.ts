// Phase 3: QR codes and barcodes, face photos, bilingual Indian cards, regional languages, against the
// production build. The documents are synthetic (scripts/make-fixtures-vision.mjs): fake data, a fake QR
// payload, a public-domain painting as the "photo".
import fs from 'node:fs';
import { test, expect } from './fixtures';
import { countCodes, downloadOutput, fixture, maskFile, measure, shrink, type Box, type Fixture } from './helpers';
import { HEAVY, scaled } from './timing';

const regions = (fx: Fixture, category: string) => fx.pii.filter((r) => r.category === category);
const dark = async (page: import('@playwright/test').Page, fx: Fixture, out: { bytes: Buffer }, boxes: Box[]) =>
  (await measure(page, { bytes: out.bytes, mime: fx.mime }, boxes)).stats.map((s) => s.dark);

test('masks the QR code, the photo and both name lines on an Aadhaar front, English-only OCR', async ({ page }) => {
  const fx = fixture('aadhaar-qr-front');
  await page.goto('/');
  const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };
  expect(await countCodes(page, original), 'the specimen QR is readable before masking').toBeGreaterThanOrEqual(1);

  const out = await maskFile(page, fx.path);
  console.log('aadhaar-qr-front ->', out.summary);
  const [qr] = regions(fx, 'qr');
  const [face] = regions(fx, 'face');
  const names = regions(fx, 'name'); // the regional line and the English line
  expect(names).toHaveLength(2);
  const boxes = [shrink(qr.bbox, 0.05, 0.05), shrink(face.bbox, 0.25, 0.25), ...names.map((n) => shrink(n.bbox)), ...['dob', 'aadhaar'].flatMap((c) => regions(fx, c).map((r) => shrink(r.bbox)))];
  const shares = await dark(page, fx, out, boxes);
  expect.soft(shares[0], 'QR code is masked').toBeGreaterThan(0.85);
  expect.soft(shares[1], 'photo is masked').toBeGreaterThan(0.85);
  expect.soft(shares[2], 'regional name line is masked').toBeGreaterThan(0.85);
  expect.soft(shares[3], 'English name line is masked').toBeGreaterThan(0.85);
  shares.slice(4).forEach((s, i) => expect.soft(s, `field ${i} is masked`).toBeGreaterThan(0.85));
  expect(await countCodes(page, { bytes: out.bytes, mime: fx.mime }), 'no QR code can be read from the output').toBe(0);
  for (const label of ['header', 'gender', 'footer-text']) {
    const keep = fx.keep.find((k) => k.label === label)!;
    const [{ diff }] = (await measure(page, { bytes: out.bytes, mime: fx.mime }, [keep.bbox], original)).stats;
    expect.soft(diff, `${label} is unchanged`).toBeLessThan(0.5);
  }
});

test('masks the QR code and the bilingual address block on an Aadhaar back, English-only OCR', async ({ page }) => {
  const fx = fixture('aadhaar-qr-back');
  await page.goto('/');
  const out = await maskFile(page, fx.path);
  console.log('aadhaar-qr-back ->', out.summary);
  const boxes = [...regions(fx, 'qr'), ...regions(fx, 'address-regional'), ...regions(fx, 'address'), ...regions(fx, 'aadhaar')].map((r) => shrink(r.bbox, r.category === 'qr' ? 0.05 : 0.05, r.category === 'qr' ? 0.05 : 0.2));
  const shares = await dark(page, fx, out, boxes);
  shares.forEach((s, i) => expect.soft(s, `region ${i} is masked`).toBeGreaterThan(0.85));
  expect(await countCodes(page, { bytes: out.bytes, mime: fx.mime })).toBe(0);
});

test('masks PDF417 and Code128 barcodes', async ({ page }) => {
  const fx = fixture('barcode-card');
  await page.goto('/');
  const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };
  expect(await countCodes(page, original), 'both specimen barcodes are readable before masking').toBe(2);
  const out = await maskFile(page, fx.path);
  console.log('barcode-card ->', out.summary);
  const shares = await dark(page, fx, out, regions(fx, 'qr').map((r) => shrink(r.bbox, 0.1, 0.1)));
  shares.forEach((s, i) => expect.soft(s, `barcode ${i} is masked`).toBeGreaterThan(0.85));
  expect(await countCodes(page, { bytes: out.bytes, mime: fx.mime })).toBe(0);
});

test('masks a face photo on a plain card (JPEG)', async ({ page }) => {
  const fx = fixture('photo-card');
  await page.goto('/');
  const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };
  const out = await maskFile(page, fx.path);
  console.log('photo-card ->', out.summary);
  expect(out.chips.join(' ')).toContain('Face');
  const [face] = regions(fx, 'face');
  const [s] = await dark(page, fx, out, [shrink(face.bbox, 0.25, 0.25)]);
  expect(s).toBeGreaterThan(0.85);
  for (const keep of fx.keep) {
    const [{ diff }] = (await measure(page, { bytes: out.bytes, mime: fx.mime }, [keep.bbox], original)).stats;
    expect.soft(diff, `${keep.label} is unchanged`).toBeLessThan(6);
  }
});

test('signature is masked only when switched on (best effort, off by default)', async ({ page }) => {
  const fx = fixture('signature-form');
  const [sig] = regions(fx, 'signature');
  const ink = shrink(sig.bbox, 0.12, 0.28);
  const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };

  await page.goto('/');
  const off = await maskFile(page, fx.path);
  expect((await measure(page, { bytes: off.bytes, mime: fx.mime }, [sig.bbox], original)).stats[0].diff, 'signature untouched while the category is off').toBeLessThan(0.5);
  await page.getByRole('button', { name: 'Start over' }).click();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Signature (best effort)').check();
  await page.keyboard.press('Escape');
  const on = await maskFile(page, fx.path);
  console.log('signature-form ->', on.summary);
  expect(on.summary).toContain('Signature');
  expect((await dark(page, fx, on, [ink]))[0]).toBeGreaterThan(0.85);
  for (const label of ['title', 'body', 'label', 'footer']) {
    const keep = fx.keep.find((k) => k.label === label)!;
    expect.soft((await measure(page, { bytes: on.bytes, mime: fx.mime }, [keep.bbox], original)).stats[0].diff, `${label} is unchanged`).toBeLessThan(0.5);
  }
});

const HIN_FILE = '/ocr/lang/hin.traineddata.gz';
/** Every URL held by any Cache Storage cache (the service worker's precache and runtime caches). */
const cachedUrls = (page: import('@playwright/test').Page) =>
  page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat());

test('Hindi: choosing the language downloads its data from our origin, masks the Hindi form, then works offline', async ({ page, context }) => {
  test.setTimeout(scaled(120_000)); // two OCR runs with a larger model set
  const fx = fixture('hindi-form');
  const langRequests: string[] = [];
  page.on('request', (r) => /traineddata/.test(r.url()) && langRequests.push(new URL(r.url()).pathname));
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // not part of the first download: neither requested nor precached until chosen
  expect((await cachedUrls(page)).some((u) => u.includes('hin.traineddata'))).toBe(false);
  expect(langRequests).not.toContain(HIN_FILE);

  const settings = page.getByRole('dialog', { name: 'Settings' });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(settings.getByTestId('languages')).toContainText('Hindi');
  await expect(settings.getByTestId('languages')).toContainText('1.3 MB'); // the size is shown before anything is downloaded
  await settings.getByTestId('lang-hin').check();
  await expect(settings.getByTestId('languages')).toContainText('Downloads 1.3 MB');
  await page.keyboard.press('Escape');
  expect(langRequests).not.toContain(HIN_FILE); // choosing alone downloads nothing

  const out = await maskFile(page, fx.path);
  console.log('hindi-form ->', out.summary);
  expect(langRequests.filter((p) => p === HIN_FILE)).toHaveLength(1);
  const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };
  const shares = await dark(page, fx, out, fx.pii.map((r) => shrink(r.bbox)));
  fx.pii.forEach((r, i) => expect.soft(shares[i], `${r.category} "${r.text}" is masked`).toBeGreaterThan(0.85));
  for (const keep of fx.keep) expect.soft((await measure(page, { bytes: out.bytes, mime: fx.mime }, [keep.bbox], original)).stats[0].diff, `${keep.label} is unchanged`).toBeLessThan(0.5);

  // cached on first use, so it works without a network
  await expect.poll(async () => (await cachedUrls(page)).some((u) => u.endsWith(HIN_FILE)), { timeout: scaled(15_000) }).toBe(true);
  await context.setOffline(true);
  await page.reload();
  const again = await maskFile(page, fx.path);
  const shares2 = await dark(page, fx, again, fx.pii.map((r) => shrink(r.bbox)));
  fx.pii.forEach((r, i) => expect.soft(shares2[i], `offline: ${r.category} is masked`).toBeGreaterThan(0.85));
  await expect(page.getByText(/could not be searched/)).toHaveCount(0); // the QR reader and the face model came from the cache too
  await context.setOffline(false);
});

test.describe('browser set to Hindi', () => {
  test.use({ locale: 'hi-IN' });
  test('shows a one-line hint and downloads nothing until the language is chosen', async ({ page }) => {
    const langRequests: string[] = [];
    page.on('request', (r) => /traineddata/.test(r.url()) && langRequests.push(new URL(r.url()).pathname));
    await page.goto('/');
    const hint = page.getByTestId('language-hint');
    await expect(hint).toContainText('Your browser is set to Hindi');
    await hint.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await page.getByTestId('lang-hin').check();
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0); // chosen: no more hint
    expect(langRequests).not.toContain(HIN_FILE);
  });
});

test('no hint when the browser is not set to an Indian language', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
  await expect(page.getByTestId('language-hint')).toHaveCount(0);
});

/** Processes `name` with the given categories off, turns them on, runs Double-check and returns the panel. */
async function leftUnmasked(page: import('@playwright/test').Page, name: string, off: string[], labels: (string | RegExp)[]) {
  const fx = fixture(name);
  await page.addInitScript((cats) => localStorage.setItem('maskmango.settings.v1', JSON.stringify({ categories: Object.fromEntries(cats.map((c) => [c, false])) })), off);
  await page.goto('/');
  const first = await maskFile(page, fx.path);
  expect(first.chips.join(' ')).not.toMatch(/QR|Face/);
  // ...then switched on: Double-check follows the current Settings
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  for (const l of labels) await settings.getByLabel(l).check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  return { fx, first, panel };
}

test('Double-check finds barcodes that were left unmasked, and "Mask these too" covers them', async ({ page }) => {
  const { fx, first, panel } = await leftUnmasked(page, 'barcode-card', ['qr'], [/QR codes/]);
  expect(await countCodes(page, { bytes: first.bytes, mime: fx.mime }), 'both barcodes are still readable in the output').toBe(2);
  await expect(panel.getByRole('img', { name: /QR code on page 1, as it appears in the output/ })).toHaveCount(2);
  await panel.getByRole('button', { name: 'Mask these too' }).click();
  await expect(panel).toContainText(/Added \d+ masks?/);
  const fixed = await downloadOutput(page);
  expect(await countCodes(page, { bytes: fixed.bytes, mime: fx.mime })).toBe(0);
  const shares = await dark(page, fx, fixed, regions(fx, 'qr').map((r) => shrink(r.bbox, 0.1, 0.1)));
  shares.forEach((s, i) => expect(s, `barcode ${i} is masked now`).toBeGreaterThan(0.85));
  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  await expect(panel.getByRole('img', { name: /QR code on page/ })).toHaveCount(0);
});

test('Double-check finds a face photo that was left unmasked, and "Mask these too" covers it', async ({ page }) => {
  const { fx, panel } = await leftUnmasked(page, 'photo-card', ['face'], ['Face photos']);
  await expect(panel.getByRole('img', { name: /Face on page 1, as it appears in the output/ })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Mask these too' }).click();
  await expect(panel).toContainText(/Added \d+ masks?/);
  const fixed = await downloadOutput(page);
  const [face] = regions(fx, 'face');
  expect((await dark(page, fx, fixed, [shrink(face.bbox, 0.25, 0.25)]))[0], 'photo is masked now').toBeGreaterThan(0.85);
  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  await expect(panel.getByRole('img', { name: /Face on page/ })).toHaveCount(0);
});

test('Settings says how QR reading and faces run on this browser', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  // headless Chromium on Linux has no built-in barcode reader: the downloaded one is used
  await expect(settings.getByTestId('engine-qr')).toHaveText(/Built-in|Downloaded/);
  await expect(settings.getByTestId('engine-face')).toHaveText('Ready');
  await expect(settings.getByLabel(/QR codes & barcodes/)).toBeChecked();
  await expect(settings.getByLabel('Face photos')).toBeChecked();
  await expect(settings.getByLabel('Signature (best effort)')).not.toBeChecked();
});

test('a browser that reads barcodes itself says "Built-in" and never loads the downloaded reader', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  const fx = fixture('barcode-card');
  const codes = regions(fx, 'qr').map((r) => r.bbox);
  // A stand-in for the browser's BarcodeDetector that "finds" the two codes at their known corners.
  await page.addInitScript((boxes) => {
    const formats = ['qr_code', 'data_matrix', 'pdf417', 'aztec', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'ean_13', 'ean_8', 'upc_a', 'upc_e'];
    (window as unknown as Record<string, unknown>).BarcodeDetector = class {
      static async getSupportedFormats() {
        return formats;
      }
      async detect() {
        return boxes.map((b: { x: number; y: number; w: number; h: number }) => ({ cornerPoints: [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }] }));
      }
    };
  }, codes);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByTestId('engine-qr')).toHaveText('Built-in');
  await page.keyboard.press('Escape');
  const out = await maskFile(page, fx.path);
  expect(out.summary).toContain('QR code 2');
  const shares = await dark(page, fx, out, codes.map((b) => shrink(b, 0.1, 0.1)));
  shares.forEach((s, i) => expect(s, `code ${i} is masked`).toBeGreaterThan(0.85));
  expect(requested.some((p) => p.includes('zxing'))).toBe(false);
});

test('a browser without WebAssembly SIMD hides the face option, still masks QR codes and says nothing about faces', async ({ page }) => {
  await page.addInitScript(() => {
    const real = WebAssembly.validate.bind(WebAssembly);
    // the SIMD feature probe validates a tiny module that uses v128; say no to anything that does
    WebAssembly.validate = (bytes: BufferSource) => (new Uint8Array(bytes as ArrayBuffer).includes(0xfd) ? false : real(bytes));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByTestId('engine-qr')).toBeVisible();
  await expect(settings.getByLabel('Face photos')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const out = await maskFile(page, fixture('aadhaar-qr-front').path);
  expect(out.summary).toContain('QR code 1');
  expect(out.summary).not.toContain('Face');
  await expect(page.getByText(/could not be searched/)).toHaveCount(0); // nothing to apologise for: the option is simply not offered
});

test('vision engines load only when needed, only from our origin, under the strict CSP, and are not precached', async ({ page }) => {
  const requested: string[] = [];
  const violations: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).origin + new URL(r.url()).pathname));
  page.on('console', (m) => /Content Security Policy|Refused to/.test(m.text()) && violations.push(m.text()));
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // the first download does not include the vision engines or the model
  expect(requested.filter((u) => u.includes('/vision/'))).toEqual([]);
  expect((await cachedUrls(page)).filter((u) => u.includes('/vision/') || u.includes('zxing') || u.includes('.onnx'))).toEqual([]);

  const fx = fixture('aadhaar-qr-front');
  await maskFile(page, fx.path);
  const used = requested.filter((u) => u.includes('/vision/'));
  const origin = new URL(page.url()).origin;
  for (const name of ['zxing_reader.wasm', 'yunet.onnx', 'ort/ort-wasm-simd-threaded.wasm', 'ort/ort-wasm-simd-threaded.mjs']) {
    expect(used, name).toContain(`${origin}/vision/${name}`);
  }
  // an ID card is a document: the photo-only models (plates, small text) are not downloaded for it
  for (const name of ['plate-detector.onnx', 'ppocr-det.onnx', 'ppocr-rec.onnx']) expect(used, name).not.toContain(`${origin}/vision/${name}`);
  expect(violations, 'no Content-Security-Policy violation').toEqual([]);
  // kept by the service worker's runtime cache after first use
  await expect.poll(async () => (await cachedUrls(page)).filter((u) => u.includes('/vision/')).length, { timeout: scaled(15_000) }).toBeGreaterThanOrEqual(4);
});
