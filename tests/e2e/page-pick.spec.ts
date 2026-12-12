// Ways of choosing what to mask: tapping words on the page, ticking matches, a stretch of words, keeping the last
// digits of a number, and one drawn box on every page.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { downloadOutput, maskFile, measure, pdfPageImages } from './helpers';
import { HEAVY } from './timing';

const SIZE = 16;
const AADHAAR = '2345 6789 0124';
const ACCOUNT = '123456789012';

/** Two made-up pages; `spots` says where (in points) parts of page 1 are. */
async function statement(): Promise<{ pdf: Buffer; spots: Record<string, { x: number; y: number; w: number; h: number }> }> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const wide = (t: string) => font.widthOfTextAtSize(t, SIZE);
  const spots: Record<string, { x: number; y: number; w: number; h: number }> = {};
  const spot = (name: string, before: string, text: string, baseline: number) => (spots[name] = { x: 40 + wide(before), y: 842 - baseline - SIZE * 0.6, w: wide(text), h: SIZE * 0.4 });
  for (let n = 0; n < 2; n++) {
    const p = doc.addPage([595, 842]);
    const line = (text: string, baseline: number) => p.drawText(text, { x: 40, y: baseline, size: SIZE, font });
    line('Specimen statement, all values invented.', 780);
    line('Codeword Bluebird is mentioned here.', 700);
    line('Second line of the made up note', 670);
    if (n === 0) {
      line(`Aadhaar: ${AADHAAR}`, 620);
      line(`Account number: ${ACCOUNT}`, 590);
    }
  }
  spot('bluebird', 'Codeword ', 'Bluebird', 700);
  spot('aadhaarHidden', 'Aadhaar: ', '2345 6789', 620);
  spot('aadhaarShown', 'Aadhaar: 2345 6789 ', '0124', 620);
  spot('accountHidden', 'Account number: ', '12345678', 590);
  // the mask errs a quarter digit into the ninth: look at the last three
  spot('accountShown', 'Account number: 123456789', '012', 590);
  return { pdf: Buffer.from(await doc.save()), spots };
}

async function open(page: Page) {
  const s = await statement();
  await page.goto('/');
  await maskFile(page, { name: 'statement.pdf', mimeType: 'application/pdf', buffer: s.pdf });
  return s.spots;
}

const tapPage = async (page: Page, spot: { x: number; y: number; w: number; h: number }) => {
  const overlay = page.getByTestId('overlay');
  const bb = (await overlay.boundingBox())!;
  await overlay.click({ position: { x: ((spot.x + spot.w / 2) / 595) * bb.width, y: ((spot.y + spot.h / 2) / 842) * bb.height } });
};

const nextPage = (page: Page) => page.getByRole('button', { name: 'Next page' }).click();
const pressed = (page: Page, name: string) => page.getByTestId('text-panel').getByRole('button', { name, exact: true });

test('a word is masked by tapping it on the page, and then on all pages @phone', async ({ page }) => {
  const spots = await open(page);
  await page.getByTestId('edit-toggle').click();
  await tapPage(page, spots.bluebird);
  await expect(page.getByTestId('summary')).toContainText('Picked text 1');
  const bar = page.getByTestId('pick-bar');
  await expect(bar).toContainText('“Bluebird”: 1 more place not masked, on page 2.');
  await bar.getByRole('button', { name: 'Mask on all pages' }).click();
  await expect(page.getByTestId('summary')).toContainText('Picked text 2');
});

test('matches can be ticked one by one', async ({ page }) => {
  await open(page);
  await page.getByTestId('text-toggle').click();
  const panel = page.getByTestId('text-panel');
  await panel.getByLabel('Find on all pages').fill('bluebird');
  await panel.getByLabel('Choose matches one by one').check();
  const rows = panel.getByTestId('matches').getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('Page 2: Codeword Bluebird is mentioned here.');
  await rows.nth(1).getByRole('checkbox').uncheck();
  await panel.getByRole('button', { name: 'Mask 1 ticked' }).click();
  await expect(rows).toHaveCount(1);
  await expect(pressed(page, 'Bluebird')).toHaveAttribute('aria-pressed', 'true');
  await rows.first().getByRole('button', { name: 'Show match on page 2' }).click();
  await expect(pressed(page, 'Bluebird')).toHaveAttribute('aria-pressed', 'false');
});

test('everything from one word to another is masked, over two lines', async ({ page }) => {
  await open(page);
  await page.getByTestId('text-toggle').click();
  for (const how of ['button', 'shift']) {
    await pressed(page, 'mentioned').click();
    if (how === 'button') {
      await page.getByTestId('pick-bar').getByRole('button', { name: 'Mask up to another word' }).click();
      await pressed(page, 'line').click();
    } else await pressed(page, 'line').click({ modifiers: ['Shift'] });
    for (const w of ['mentioned', 'here.', 'Second', 'line']) await expect(pressed(page, w)).toHaveAttribute('aria-pressed', 'true');
    for (const w of ['is', 'of']) await expect(pressed(page, w)).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(pressed(page, 'mentioned')).toHaveAttribute('aria-pressed', 'false');
  }
});

test('the last 4 digits of a number can be left readable, and Double-check accepts it', async ({ page }) => {
  const spots = await open(page);
  await page.getByTestId('text-toggle').click();
  const panel = page.getByTestId('text-panel');
  await panel.getByRole('button', { name: 'Masks', exact: true }).click();
  const boxes = panel.getByRole('checkbox', { name: /Keep last 4 visible/ });
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await box.check();

  const out = await downloadOutput(page);
  const [first] = await pdfPageImages(out.bytes);
  const k = first.widthPx / first.widthPt;
  const names = ['aadhaarHidden', 'aadhaarShown', 'accountHidden', 'accountShown'];
  const res = await measure(page, { bytes: first.jpeg, mime: 'image/jpeg' }, names.map((n) => ({ x: spots[n].x * k, y: spots[n].y * k, w: spots[n].w * k, h: spots[n].h * k })));
  const dark = Object.fromEntries(names.map((n, i) => [n, res.stats[i].dark]));
  expect(dark.aadhaarHidden, 'first eight digits masked').toBeGreaterThan(0.9);
  expect(dark.accountHidden, 'first eight digits masked').toBeGreaterThan(0.9);
  expect(dark.aadhaarShown, 'last four readable').toBeLessThan(0.6);
  expect(dark.accountShown, 'last digits readable').toBeLessThan(0.6);

  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(page.getByText('What was checked')).toBeVisible({ timeout: HEAVY });
  await expect(page.getByRole('button', { name: 'Mask these too' })).toHaveCount(0);
});

test('a drawn box can go on every page', async ({ page }) => {
  await open(page);
  await page.getByTestId('edit-toggle').click();
  const bb = (await page.getByTestId('overlay').boundingBox())!;
  await page.mouse.move(bb.x + bb.width * 0.6, bb.y + bb.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width * 0.9, bb.y + bb.height * 0.1, { steps: 5 });
  await page.mouse.up();
  await page.getByTestId('pick-bar').getByRole('button', { name: 'Copy box to all pages' }).click();
  await expect(page.getByTestId('summary')).toContainText('Drawn boxes 2');
  await nextPage(page);
  await expect(page.getByRole('button', { name: 'Mask: Drawn box 1' })).toBeVisible();
});
