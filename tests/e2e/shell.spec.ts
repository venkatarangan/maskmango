import { test, expect } from './fixtures';

const MB = 1024 * 1024;

test('home page shows the promise, the drop zone and the privacy line', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/^MaskMango/);
  await expect(page.getByRole('link', { name: 'MaskMango home' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://github.com/venkatarangan/maskmango');
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose file' })).toBeVisible();
  await expect(page.getByText('Your files never leave your device')).toBeVisible();
  await expect(page.getByRole('link', { name: 'mangoidiots.com' })).toHaveAttribute('href', 'https://mangoidiots.com');
  await expect(page.locator('footer.footer')).toContainText('Free and open source (MIT)');
  await expect(page.getByText('I wanted a simple way to hide those details before sharing the file.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Why I built it' })).toHaveAttribute('href', '/about/#why');
  const mango = page.getByRole('link', { name: /^PDF Mango/ });
  await expect(mango).toHaveAttribute('href', 'https://pdf.mangoidiots.com/');
  await expect(mango).toHaveAttribute('target', '_blank');
  await expect(mango).toHaveAttribute('rel', 'noopener');
});

test('production build carries the strict CSP and it is never violated', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => m.text().includes('Content Security Policy') && violations.push(m.text()));
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp).toContain("connect-src 'self' blob: data:");
  expect(csp).not.toContain('huggingface');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.goto('/about/');
  expect(violations).toEqual([]);
});

test('about page is reachable and static', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about\/$/);
  await expect(page.getByRole('heading', { name: 'About MaskMango' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Why I built Mask Mango' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Built with AI' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^PDF Mango/ })).toHaveAttribute('href', 'https://pdf.mangoidiots.com/');
  await expect(page.getByRole('heading', { name: 'Limits and disclaimer' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Books by the author' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'The Founder Catalyst' })).toHaveAttribute('href', 'https://thefoundercatalyst.com/fcbook/');
  await expect(page.getByRole('link', { name: 'privacy policy' })).toHaveAttribute('href', '/privacy/');
});

test('privacy policy is linked from the footer and says what it must', async ({ page }) => {
  await page.goto('/');
  await page.locator('footer.footer').getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/\/privacy\/$/);
  await expect(page.getByRole('heading', { name: 'Privacy policy' })).toBeVisible();
  await expect(page.getByText('Effective 12 December 2026')).toBeVisible();
  await expect(page.getByText('maskmango.settings.v1')).toBeVisible();
  await expect(page.getByRole('link', { name: 'GitHub General Privacy Statement' })).toBeVisible();
});

test('drop zone rejects an 11 MB file', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(11 * MB) });
  await expect(page.getByRole('alert')).toContainText('11 MB');
  await expect(page.getByRole('alert')).toContainText('limit is 10 MB');
  await expect(page.getByTestId('picked')).toHaveCount(0);
});

test('drop zone rejects an unsupported type', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toContainText('not supported');
});

test('settings drawer saves overrides to localStorage and Reset clears them', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const drawer = page.getByRole('dialog', { name: 'Settings' });
  await expect(drawer).toBeVisible();

  await drawer.getByLabel('Noise').selectOption('high');
  await drawer.getByLabel('Religion').check();
  const stored = await page.evaluate(() => localStorage.getItem('maskmango.settings.v1'));
  expect(JSON.parse(stored!)).toEqual({ noise: 'high', categories: { religion: true } });

  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' }).getByLabel('Noise')).toHaveValue('high');

  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(page.getByLabel('Noise')).toHaveValue('medium');
  expect(await page.evaluate(() => localStorage.getItem('maskmango.settings.v1'))).toBeNull();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('manifest declares the share target and the app name', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.name).toBe('MaskMango');
  expect(manifest.share_target.params.files[0].accept).toEqual(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
});

test('works offline after the first load, with no off-origin requests', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // The service worker takes control of the page (clientsClaim), then precaching must be finished.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.goto('/about/'); // pages visited online are also in the precache; reload both offline
  await context.setOffline(true);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
  await page.goto('/about/');
  await expect(page.getByRole('heading', { name: 'About MaskMango' })).toBeVisible();
  await context.setOffline(false);
});

test('works on a phone @phone', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Choose file' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
