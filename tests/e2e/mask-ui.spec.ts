import fs from 'node:fs';
import { test, expect } from './fixtures';
import { fixture, maskFile, measure, shrink, type Box } from './helpers';

test('shows progress while working, then the masked preview, summary and Download', async ({ page }) => {
  const fx = fixture('ssn-form');
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  await expect(page.getByTestId('progress-message')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your masked photo is ready' })).toBeVisible({ timeout: 55_000 });
  await expect(page.getByTestId('summary')).toContainText('6 items masked');
  for (const chip of ['Name 1', 'SSN 1', 'Date of birth 1', 'Phone 1', 'Email 1', 'Address 1']) await expect(page.locator('.chips')).toContainText(chip);
  await expect(page.getByRole('img', { name: 'Masked page 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Download/ })).toHaveAttribute('download', 'ssn-form-masked.webp');
  await expect(page.getByRole('button', { name: 'Start over' })).toBeVisible();
});

test('Show original switches to the unmasked image, Start over revokes the preview URLs', async ({ page }) => {
  const fx = fixture('aadhaar-front');
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  const img = page.locator('.preview img');
  await expect(img).toBeVisible({ timeout: 55_000 });
  const maskedSrc = (await img.getAttribute('src'))!;
  expect(maskedSrc).toMatch(/^blob:/);

  await page.getByRole('switch', { name: 'Show original' }).check();
  await expect(page.getByRole('img', { name: /Original page 1, not masked/ })).toBeVisible();
  await expect(page.getByText('Original, not masked')).toBeVisible();
  const originalSrc = (await img.getAttribute('src'))!;
  expect(originalSrc).not.toBe(maskedSrc);
  // the original really is unmasked: the card's name region is mostly light again
  const orig = await page.evaluate(async (u) => {
    const buf = new Uint8Array(await (await fetch(u)).arrayBuffer());
    let s = '';
    for (const b of buf) s += String.fromCharCode(b);
    return btoa(s);
  }, originalSrc);
  const name = fx.pii.find((r) => r.category === 'name')!;
  const m = await measure(page, { bytes: Buffer.from(orig, 'base64'), mime: fx.mime }, [shrink(name.bbox)]);
  expect(m.stats[0].dark).toBeLessThan(0.5);

  await page.getByRole('switch', { name: 'Show original' }).uncheck();
  await expect(page.getByRole('img', { name: 'Masked page 1' })).toBeVisible();

  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
  for (const url of [maskedSrc, originalSrc]) {
    expect(await page.evaluate((u) => fetch(u).then(() => 'alive', () => 'revoked'), url)).toBe('revoked');
  }
});

test('Settings are respected: a switched-off category stays visible, an optional one gets masked', async ({ page }) => {
  const fx = fixture('ssn-form');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Email address').uncheck();
  await page.keyboard.press('Escape');
  const out = await maskFile(page, fx.path);
  expect(out.summary).not.toContain('Email');
  expect(out.summary).toContain('SSN 1');
  const email = fx.pii.find((r) => r.category === 'email')!;
  const m = await measure(page, { bytes: out.bytes, mime: fx.mime }, [shrink(email.bbox)]);
  expect(m.stats[0].dark).toBeLessThan(0.4); // still readable text on white

  // optional category: sex is off by default, mask it when asked
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Sex or gender').check();
  await page.keyboard.press('Escape');
  const aad = fixture('aadhaar-front');
  const out2 = await maskFile(page, aad.path);
  expect(out2.summary).toContain('Sex or gender 1');
});

test('paste: an image from the clipboard is masked', async ({ page }) => {
  const fx = fixture('pan');
  await page.goto('/');
  await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'image.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, fs.readFileSync(fixture('aadhaar-back').path).toString('base64'));
  await expect(page.getByRole('link', { name: /Download/ })).toBeVisible({ timeout: 55_000 });
  await expect(page.getByRole('link', { name: /Download/ })).toHaveAttribute('download', 'image-masked.png');
  await expect(page.getByTestId('summary')).toContainText('Aadhaar 1');
  void fx;
});

test('a very large photo (4200 x 2800) is read at reduced size and masked at full size', async ({ page }) => {
  await page.goto('/');
  const made = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 4200;
    c.height = 2800;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#111';
    ctx.font = '150px "Liberation Sans", Arial, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('SPECIMEN sheet for testing only', 300, 400);
    const label = 'Mobile: ';
    const number = '98765 43210';
    ctx.fillText(label, 300, 1200);
    const x = 300 + ctx.measureText(label).width;
    ctx.fillText(number, x, 1200);
    const w = ctx.measureText(number).width;
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of buf) s += String.fromCharCode(b);
    return { b64: btoa(s), box: { x, y: 1200, w, h: 150 } };
  });
  const out = await maskFile(page, { name: 'big.png', mimeType: 'image/png', buffer: Buffer.from(made.b64, 'base64') });
  expect(out.summary).toContain('Phone 1');
  const m = await measure(page, { bytes: out.bytes, mime: 'image/png' }, [shrink(made.box as Box, 0.05, 0.25)]);
  expect(m.width).toBe(4200);
  expect(m.height).toBe(2800);
  expect(m.stats[0].dark).toBeGreaterThan(0.85);
});

test('a small photo (600 x 140) is enlarged for reading and still masked', async ({ page }) => {
  await page.goto('/');
  const made = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 140;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 600, 140);
    ctx.fillStyle = '#111';
    ctx.font = '30px "Liberation Sans", Arial, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('Email: test.person@example.com', 20, 50);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.95));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of buf) s += String.fromCharCode(b);
    return btoa(s);
  });
  const out = await maskFile(page, { name: 'tiny.jpeg', mimeType: 'image/jpeg', buffer: Buffer.from(made, 'base64') });
  expect(out.filename).toBe('tiny-masked.jpeg');
  expect(out.summary).toContain('Email 1');
});

test('no Content-Security-Policy violation or script error while masking an image and a PDF', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto('/');
  await maskFile(page, fixture('passport').path);
  await page.getByRole('button', { name: 'Start over' }).click();
  await maskFile(page, fixture('payslip').path);
  expect(problems).toEqual([]);
});

test('Cancel stops a job and returns to the start', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fixture('passport').path);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
});

test('OCR and everything else works offline after the first visit', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // the app fetches the OCR core for this browser once idle; wait until the service worker has cached it
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const keys = await (await caches.open('maskmango-engine-v1')).keys();
          return keys.some((k) => k.url.includes('/ocr/core/tesseract-core'));
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
  const image = await maskFile(page, fixture('aadhaar-front').path);
  expect(image.summary).toContain('Aadhaar 1');
  await page.getByRole('button', { name: 'Start over' }).click();
  const pdf = await maskFile(page, fixture('payslip').path);
  expect(pdf.summary).toContain('PAN 1');
  await context.setOffline(false);
});

test('Web Share Target: a shared file is masked, and nothing is left in the cache', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const b64 = fs.readFileSync(fixture('aadhaar-back').path).toString('base64');
  // what the phone's Share sheet does: POST the file to the share-target URL
  const shared = await page.evaluate(async (data) => {
    const bin = atob(data);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const form = new FormData();
    form.append('file', new File([arr], 'shared-card.png', { type: 'image/png' }));
    const res = await fetch('/share-target/', { method: 'POST', body: form, redirect: 'manual' });
    const keys = await (await caches.open('maskmango-share-v1')).keys();
    return { redirected: res.type === 'opaqueredirect', stored: keys.length };
  }, b64);
  expect(shared).toEqual({ redirected: true, stored: 1 });

  await page.goto('/?share=1');
  await expect(page.getByRole('link', { name: /Download/ })).toBeVisible({ timeout: 55_000 });
  await expect(page.getByRole('link', { name: /Download/ })).toHaveAttribute('download', 'shared-card-masked.png');
  expect(new URL(page.url()).search).toBe('');
  expect(await page.evaluate(async () => (await (await caches.open('maskmango-share-v1')).keys()).length)).toBe(0);
});

test('a leftover shared file is wiped on the next normal visit', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const cache = await caches.open('maskmango-share-v1');
    await cache.put('/__shared-file__', new Response('left over'));
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).includes('maskmango-share-v1'))).toBe(false);
});

test('phone: a Take photo button appears and feeds the camera input @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await page.goto('/');
  const take = page.getByRole('button', { name: 'Take photo' });
  await expect(take).toBeVisible();
  const camera = page.locator('input[capture]');
  await expect(camera).toHaveAttribute('accept', 'image/*');
  await camera.setInputFiles(fixture('pan').path);
  await expect(page.getByRole('link', { name: /Download/ })).toBeVisible({ timeout: 55_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('desktop: no Take photo button', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop only');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Take photo' })).toHaveCount(0);
});
