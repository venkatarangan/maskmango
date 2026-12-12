// Advanced editing: the page-text panel (pick words, lines and search results to mask), and labels on masks.
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { downloadOutput, inspectPdf, maskFile, measure, pdfPageImages } from './helpers';
import { HEAVY } from './timing';

/** Two pages that name a made-up project twice over; page 1 also has a phone number and an invisible word. */
async function statement(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 0; n < 2; n++) {
    const p = doc.addPage([595, 842]);
    p.drawText('Specimen statement for testing only. All values here are invented.', { x: 40, y: 780, size: 12, font });
    p.drawText('Codeword Bluebird is mentioned here.', { x: 40, y: 700, size: 14, font });
    if (n === 1) p.drawText('Bluebirds fly south.', { x: 40, y: 620, size: 14, font });
    if (n === 0) {
      p.drawText('Phone: +91 98765 43210', { x: 40, y: 660, size: 14, font });
      p.drawText('Whiteword', { x: 40, y: 500, size: 14, font, color: rgb(1, 1, 1) });
    }
  }
  return Buffer.from(await doc.save());
}

const open = async (page: Page) => {
  await page.goto('/');
  await maskFile(page, { name: 'statement.pdf', mimeType: 'application/pdf', buffer: await statement() });
  await page.getByTestId('text-toggle').click();
  return page.getByTestId('text-panel');
};

test('the panel lists the page text, marks what cannot be seen, and masks by word, line and search', async ({ page }) => {
  const panel = await open(page);
  const bluebird = panel.getByRole('button', { name: 'Bluebird', exact: true });
  await expect(bluebird).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByRole('button', { name: '43210', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'Whiteword' })).toHaveClass(/hidden-word/);
  await expect(panel.getByRole('button', { name: 'Codeword' })).not.toHaveClass(/hidden-word/);

  await bluebird.click();
  await expect(bluebird).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('summary')).toContainText('Picked text 1');
  await bluebird.click();
  await expect(bluebird).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('summary')).not.toContainText('Picked text');

  await panel.getByRole('button', { name: 'Mask line 1' }).click();
  await expect(panel.getByRole('button', { name: 'Specimen' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(panel.getByRole('button', { name: 'Specimen' })).toHaveAttribute('aria-pressed', 'false');

  await panel.getByLabel('Find on all pages').fill('codeword bluebird');
  await expect(panel.getByTestId('find-status')).toHaveText('Found 2 on 2 pages, 2 not masked.');
  await panel.getByRole('button', { name: 'Mask 2 matches' }).click();
  await expect(panel.getByTestId('find-status')).toHaveText('Found 2 on 2 pages, 0 not masked.');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByRole('button', { name: 'Bluebird', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const out = await downloadOutput(page);
  expect((await inspectPdf(out.bytes)).textItems, 'still no text layer').toBe(0);
  for (const img of await pdfPageImages(out.bytes)) {
    const k = img.widthPx / img.widthPt;
    // the middle of "Codeword Bluebird" (baseline 700 pt)
    const box = { x: 45 * k, y: (842 - 710) * k, w: 100 * k, h: 8 * k };
    const res = await measure(page, { bytes: img.jpeg, mime: 'image/jpeg' }, [box]);
    expect(res.stats[0].dark).toBeGreaterThan(0.9);
  }
});

test('pressing a word offers the same word on all pages @phone', async ({ page }) => {
  const panel = await open(page);
  const bluebird = panel.getByRole('button', { name: 'Bluebird', exact: true });
  const bar = panel.getByTestId('pick-bar');
  await expect(bar).toHaveCount(0);
  await bluebird.click();
  await expect(bar).toContainText('“Bluebird”: 1 more place not masked, on page 2.');
  const all = bar.getByRole('button', { name: 'Mask on all pages' });
  await expect(all).toBeInViewport();
  const clear = await page.evaluate(() => document.querySelector('.pick-bar')!.getBoundingClientRect().bottom <= document.querySelector('.result.review .actions')!.getBoundingClientRect().top);
  expect(clear, 'not under the action buttons').toBe(true);
  await all.click();
  await expect(bar).toContainText('Masked 1 more.');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(bar).toHaveCount(0);
  await expect(bluebird).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'Bluebirds', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(bluebird).toHaveAttribute('aria-pressed', 'false');

  // showing a word again offers nothing
  await bluebird.click();
  await expect(bar).toBeVisible();
  await bluebird.click();
  await expect(bar).toHaveCount(0);
});

test('labels are written on the masks, and Double-check does not mistake them for text showing through', async ({ page }) => {
  const panel = await open(page);
  const plain = await downloadOutput(page);
  await panel.getByRole('button', { name: 'Masks', exact: true }).click();
  await panel.getByRole('button', { name: 'Label all masks' }).click();
  await expect(panel.getByRole('textbox', { name: 'Phone 1' })).toHaveValue('[PHONE]');
  const labelled = await downloadOutput(page);
  expect(labelled.bytes.equals(plain.bytes)).toBe(false);
  expect(labelled.bytes.toString('latin1')).not.toContain('[PHONE]'); // drawn into the pixels, not stored as text
  expect((await inspectPdf(labelled.bytes)).textItems).toBe(0);

  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(page.getByText('What was checked')).toBeVisible({ timeout: HEAVY });
  await expect(page.getByRole('button', { name: 'Mask these too' })).toHaveCount(0);

  await panel.getByRole('textbox', { name: 'Phone 1' }).fill('[CONTACT]');
  await panel.getByRole('textbox', { name: 'Phone 1' }).blur();
  await expect(panel.getByRole('textbox', { name: 'Phone 1' })).toHaveValue('[CONTACT]');
  await panel.getByRole('button', { name: 'Remove labels' }).click();
  await expect(panel.getByRole('textbox', { name: 'Phone 1' })).toHaveValue('');
});

test('phone: the panel takes the place of the preview @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a wide screen shows both');
  const panel = await open(page);
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('viewport')).toBeHidden();
  await panel.getByRole('button', { name: 'Bluebird', exact: true }).click();
  await page.getByTestId('text-toggle').click();
  await expect(page.getByTestId('viewport')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
