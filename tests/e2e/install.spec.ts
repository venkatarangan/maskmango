import { expect, test } from '@playwright/test';

test('the install button shows the steps when the browser offers no prompt @phone', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('install-app').click();
  await expect(page.getByRole('dialog')).toContainText(/Home screen|address bar/);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('the install button uses the browser prompt when there is one', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('install-app')).toBeVisible();
  await page.evaluate(() => {
    const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => void ((window as unknown as { prompted: boolean }).prompted = true),
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    window.dispatchEvent(offer);
  });
  await page.getByTestId('install-app').click();
  expect(await page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('search files and structured data are served', async ({ page, request }) => {
  for (const path of ['/robots.txt', '/sitemap.xml', '/llms.txt']) expect((await request.get(path)).ok()).toBe(true);
  await page.goto('/');
  const data = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  expect(data['@type']).toBe('WebApplication');
});
