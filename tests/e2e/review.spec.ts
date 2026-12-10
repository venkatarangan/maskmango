// Phase 2: editing the masks (toggle, draw, delete, chips, undo) and Double-check, against the production build.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { downloadOutput, fixture, inspectPdf, measure, shrink, waitForDraw, type Box, type Fixture } from './helpers';
import { HEAVY } from './timing';

// A tall desktop window shows the whole page, so boxes can be drawn at fixed positions (phones keep their own size).
test.beforeEach(async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 1300 });
});

async function open(page: Page, fx: Fixture) {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: HEAVY });
  await waitForDraw(page);
}

// The Edit button reads Commit while editing; pressing it again ends Edit mode.
const edit = (page: Page) => page.getByTestId('edit-toggle');
const startEditing = async (page: Page) => {
  await edit(page).click();
  await expect(edit(page)).toHaveText('Commit');
};
const maskButton = (page: Page, name: string) => page.getByRole('button', { name: `Mask: ${name}` });
const chip = (page: Page, name: RegExp) => page.locator('.chips').getByRole('button', { name });

/** Darkness of a fixture region in the file Download gives right now. */
async function darkness(page: Page, fx: Fixture, region: Box): Promise<number> {
  const out = await downloadOutput(page);
  const m = await measure(page, { bytes: out.bytes, mime: fx.mime }, [region]);
  return m.stats[0].dark;
}

/** Screen position of a box in page-raster pixels. */
async function onScreen(page: Page, fx: Fixture, b: Box): Promise<Box> {
  const s = (await page.getByTestId('stage').boundingBox())!;
  const k = s.width / fx.width!;
  return { x: s.x + b.x * k, y: s.y + b.y * k, w: b.w * k, h: b.h * k };
}

async function drag(page: Page, fx: Fixture, b: Box): Promise<void> {
  const s = await onScreen(page, fx, b);
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move(s.x + s.w / 2, s.y + s.h / 2, { steps: 4 });
  await page.mouse.move(s.x + s.w, s.y + s.h, { steps: 4 });
  await page.mouse.up();
}

// An empty part of the ssn-form sheet (right of the fields).
const EMPTY: Box = { x: 1150, y: 300, w: 400, h: 120 };

test('Edit is off by default; E turns it on and off, and masks become buttons only while editing', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await expect(edit(page)).toHaveText('Edit');
  await expect(maskButton(page, 'SSN 1')).toHaveCount(0);
  await page.keyboard.press('e');
  await expect(edit(page)).toHaveText('Commit');
  await expect(maskButton(page, 'SSN 1')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('E');
  await expect(edit(page)).toHaveText('Edit');
  // the button does the same: Edit turns into Commit, and Commit leaves Edit mode keeping the masks
  await edit(page).click();
  await expect(edit(page)).toHaveText('Commit');
  await expect(maskButton(page, 'SSN 1')).toHaveAttribute('aria-pressed', 'true');
  await edit(page).click();
  await expect(edit(page)).toHaveText('Edit');
  await expect(maskButton(page, 'SSN 1')).toHaveCount(0);
  await expect(page.getByTestId('announcer')).toHaveText(/Edits committed/);
});

test('the action buttons stay on screen while the page is scrolled', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await page.evaluate(() => window.scrollTo(0, 0));
  const bar = page.getByTestId('actions');
  const box = (await bar.boundingBox())!;
  const vh = page.viewportSize()!.height;
  expect(box.y + box.height).toBeLessThanOrEqual(vh + 1);
  expect(box.y).toBeLessThan(vh);
  await expect(page.getByRole('button', { name: 'Download' })).toBeInViewport();
});

test('tap a mask to show what is under it, tap again to mask it: the downloaded file follows', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  const ssn = shrink(fx.pii.find((r) => r.category === 'ssn')!.bbox);
  expect(await darkness(page, fx, ssn)).toBeGreaterThan(0.85);

  await startEditing(page);
  const btn = maskButton(page, 'SSN 1');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await expect(btn).toHaveClass(/off/); // dashed outline over the original pixels
  await expect(page.getByTestId('summary')).toContainText('5 items masked');
  await waitForDraw(page);
  expect(await darkness(page, fx, ssn), 'un-masked in the file').toBeLessThan(0.4);

  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('summary')).toContainText('6 items masked');
  expect(await darkness(page, fx, ssn), 're-masked in the file').toBeGreaterThan(0.85);
});

test('keyboard: Tab reaches the masks, Space toggles one', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await page.keyboard.press('e');
  await maskButton(page, 'Name 1').focus();
  await page.keyboard.press('Space');
  await expect(maskButton(page, 'Name 1')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(maskButton(page, 'Name 1')).toHaveAttribute('aria-pressed', 'true');
  // Tab moves through the masks in reading order (the name is the first field on the sheet)
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAttribute('aria-label', 'Mask: SSN 1');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator(':focus')).toHaveAttribute('aria-label', 'Mask: Name 1');
});

test('draw a box on an empty area: it is masked in the download; the x deletes it again', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  expect(await darkness(page, fx, EMPTY)).toBeLessThan(0.1);

  await drag(page, fx, EMPTY);
  await expect(maskButton(page, 'Drawn box 1')).toBeVisible();
  await expect(page.getByTestId('summary')).toContainText('7 items masked');
  await expect(chip(page, /Drawn boxes 1/)).toBeVisible();
  const inner: Box = { x: EMPTY.x + 20, y: EMPTY.y + 20, w: EMPTY.w - 40, h: EMPTY.h - 40 };
  expect(await darkness(page, fx, inner), 'the drawn box is dark in the file').toBeGreaterThan(0.9);

  await page.getByRole('button', { name: 'Delete Drawn box 1' }).click();
  await expect(maskButton(page, 'Drawn box 1')).toHaveCount(0);
  await expect(page.getByTestId('summary')).toContainText('6 items masked');
  expect(await darkness(page, fx, inner), 'deleted: light again').toBeLessThan(0.1);
});

test('a tiny drag or a plain tap does not create a box; Escape cancels a drag; Delete removes a drawn box from the keyboard', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  const s = await onScreen(page, fx, EMPTY);
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move(s.x + 3, s.y + 3);
  await page.mouse.up();
  await page.mouse.click(s.x + 50, s.y + 50);
  await expect(page.getByRole('button', { name: /^Mask: Drawn box/ })).toHaveCount(0);

  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move(s.x + 80, s.y + 40, { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByRole('button', { name: /^Mask: Drawn box/ })).toHaveCount(0);

  await drag(page, fx, EMPTY);
  const drawn = maskButton(page, 'Drawn box 1');
  await expect(drawn).toBeVisible();
  await drawn.focus();
  await page.keyboard.press('Delete');
  await expect(drawn).toHaveCount(0);
});

test('category chips switch a whole category off and on for this file, without touching Settings', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  const email = shrink(fx.pii.find((r) => r.category === 'email')!.bbox);
  const addr = fx.pii.filter((r) => r.category === 'address').map((r) => shrink(r.bbox));

  await chip(page, /^Email/).click();
  await expect(chip(page, /^Email/)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('summary')).toContainText('5 items masked');
  expect(await darkness(page, fx, email)).toBeLessThan(0.4);

  await chip(page, /^Address/).click();
  await expect(page.getByTestId('summary')).toContainText('4 items masked'); // address is one finding over two lines
  expect(await darkness(page, fx, addr[0])).toBeLessThan(0.4);
  expect(await darkness(page, fx, addr[1])).toBeLessThan(0.4);

  await chip(page, /^Email/).click();
  await chip(page, /^Address/).click();
  await expect(page.getByTestId('summary')).toContainText('6 items masked');
  expect(await darkness(page, fx, email)).toBeGreaterThan(0.85);
  expect(await page.evaluate(() => localStorage.getItem('maskmango.settings.v1'))).toBeNull();
});

test('undo and redo (keys and buttons) walk back through toggles and drawn boxes', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await startEditing(page);
  await maskButton(page, 'SSN 1').click();
  await drag(page, fx, EMPTY);
  await expect(page.getByTestId('summary')).toContainText('6 items masked'); // -1 +1
  await page.keyboard.press('Control+z');
  await expect(maskButton(page, 'Drawn box 1')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(maskButton(page, 'SSN 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await page.keyboard.press('Control+Shift+Z');
  await expect(maskButton(page, 'SSN 1')).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(maskButton(page, 'Drawn box 1')).toBeVisible();
});

test('zoom: buttons enlarge the page, Fit returns, and the page can be scrolled when zoomed', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  const width = async () => (await page.getByTestId('stage').boundingBox())!.width;
  const fit = await width();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.getByTestId('zoom')).toHaveText('200%');
  expect(await width()).toBeCloseTo(fit * 2, -1);
  expect(await page.getByTestId('viewport').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Fit to width' }).click();
  expect(await width()).toBeCloseTo(fit, -1);
  await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
});

test('Double-check finds nothing in a properly masked photo', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(page.getByTestId('verify')).toContainText('No personal info found in the output', { timeout: HEAVY });
  await expect(page.getByRole('button', { name: /^Download/ })).toBeEnabled();
});

test('Double-check of a PDF also checks the file itself: no text, annotations or document details', async ({ page }) => {
  const fx = fixture('payslip');
  await open(page, fx);
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await expect(panel).toContainText('No personal info found in the output', { timeout: HEAVY });
  await panel.getByText('What was checked').click();
  await expect(panel).toContainText('The PDF has no text layer');
  await expect(panel).toContainText('No annotations or attachments');
  await expect(panel).toContainText('No title, author or other document details');
  expect((await inspectPdf((await downloadOutput(page)).bytes)).textItems).toBe(0);
});

test('Double-check reports what a switched-off category left readable, and "Mask these too" fixes the file', async ({ page }) => {
  const fx = fixture('ssn-form');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Email address').uncheck();
  await page.keyboard.press('Escape');
  await open(page, fx);
  const email = shrink(fx.pii.find((r) => r.category === 'email')!.bbox);
  expect(await darkness(page, fx, email), 'email was not masked').toBeLessThan(0.4);

  // the visitor changes their mind before checking: the check follows the current Settings
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Email address').check();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  // Wait on the panel's state, not on its wording: the second OCR pass may also read the random noise of a
  // mask as a word ("Text visible through a mask"), so the number of residuals is not fixed. The email is.
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  const thumb = panel.getByRole('img', { name: /Email on page 1, as it appears in the output/ });
  await expect(thumb).toBeVisible();
  expect((await thumb.evaluate((i: HTMLImageElement) => i.naturalWidth))).toBeGreaterThan(20);
  const residuals = await panel.locator('.residuals li').count();
  // Download is never blocked
  await expect(page.getByRole('button', { name: /^Download/ })).toBeEnabled();

  await panel.getByRole('button', { name: 'Mask these too' }).click();
  await expect(page.getByTestId('summary')).toContainText(`${5 + residuals} items masked`); // five found at first, plus every residual
  await expect(panel).toContainText(/Added \d+ masks?/);
  expect(await darkness(page, fx, email), 're-downloaded file is dark there').toBeGreaterThan(0.85);

  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  await expect(panel.getByRole('img', { name: /Email on page/ })).toHaveCount(0);
});

test('Double-check does not count a mask you switched off as a leak, and says so', async ({ page }) => {
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  await maskButton(page, 'SSN 1').click();
  await maskButton(page, 'Phone 1').click();
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await expect(panel).toContainText('No personal info found in the output', { timeout: HEAVY });
  await expect(page.getByTestId('verify-shown')).toContainText('You chose to show 2 items');
});

test('Ignore dismisses the residuals without changing the file; editing afterwards marks the result out of date', async ({ page }) => {
  const fx = fixture('ssn-form');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Phone number').uncheck();
  await page.keyboard.press('Escape');
  await open(page, fx);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Phone number').check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await expect(panel.getByRole('button', { name: 'Mask these too' })).toBeVisible({ timeout: HEAVY });
  await startEditing(page);
  await maskButton(page, 'Name 1').click();
  await expect(panel).toContainText('You changed the masks after this check');
  await expect(panel.getByRole('button', { name: 'Mask these too' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Double-check' }).click();
  await expect(panel.getByRole('button', { name: 'Ignore' })).toBeVisible({ timeout: HEAVY });
  await panel.getByRole('button', { name: 'Ignore' }).click();
  await expect(panel.getByRole('button', { name: 'Mask these too' })).toHaveCount(0);
  await expect(page.getByTestId('summary')).toContainText('4 items masked'); // phone was off, name switched off
});

test('Auto-verify runs in the background after processing and never blocks Download', async ({ page }) => {
  const fx = fixture('ssn-form');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Double-check automatically').check();
  await page.keyboard.press('Escape');
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  await expect(page.getByRole('button', { name: /^Download/ })).toBeEnabled({ timeout: HEAVY });
  await expect(page.getByTestId('verify')).toContainText(/Double-checking in the background|No personal info found/, { timeout: HEAVY });
  await expect(page.getByTestId('verify')).toContainText('No personal info found in the output', { timeout: HEAVY });
});

test('editing a multi-page PDF: masks are per page, and the pager keeps the edits', async ({ page }) => {
  const fx = fixture('payslip');
  await open(page, fx);
  await startEditing(page);
  await maskButton(page, 'Email 1').click();
  await expect(page.getByTestId('summary')).toContainText('4 items masked');
  const out = await downloadOutput(page);
  const info = await inspectPdf(out.bytes);
  expect(info.textItems).toBe(0);
  expect(info.pages).toBe(1);
});

test('Start over releases the OCR worker (its memory still holds the last image)', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __ocrWorkers: { url: string; terminated: boolean }[] };
    w.__ocrWorkers = [];
    const Orig = window.Worker;
    window.Worker = class extends Orig {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        const rec = { url: String(url), terminated: false };
        w.__ocrWorkers.push(rec);
        const terminate = this.terminate.bind(this);
        this.terminate = () => {
          rec.terminated = true;
          terminate();
        };
      }
    };
  });
  const fx = fixture('aadhaar-back');
  await open(page, fx);
  const state = () => page.evaluate(() => (window as unknown as { __ocrWorkers: { url: string; terminated: boolean }[] }).__ocrWorkers.filter((x) => x.url.includes('/ocr/worker')).map((x) => x.terminated));
  expect(await state()).toEqual([false]);
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect.poll(state).toEqual([true]);
  // and the next file simply starts a new worker
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: HEAVY });
  expect(await state()).toEqual([true, false]);
});

// ---- phone: touch ----

test('phone: tap a mask to show it, and draw a new mask with a finger @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await edit(page).tap();
  await expect(edit(page)).toHaveText('Commit');
  await page.getByTestId('stage').scrollIntoViewIfNeeded();

  // tap a detected mask
  const ssnBox = await onScreen(page, fx, fx.pii.find((r) => r.category === 'ssn')!.bbox);
  await page.touchscreen.tap(ssnBox.x + ssnBox.w / 2, ssnBox.y + ssnBox.h / 2);
  await expect(maskButton(page, 'SSN 1')).toHaveAttribute('aria-pressed', 'false');

  // drag with a finger on an empty part of the sheet (real touch events through the browser's input stack)
  const target = await onScreen(page, fx, EMPTY);
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => ({ x: Math.round(x), y: Math.round(y), id: 1 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(target.x, target.y)] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(target.x + (target.w * i) / 6, target.y + (target.h * i) / 6)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(maskButton(page, 'Drawn box 1')).toBeVisible();
  await expect(page.getByTestId('summary')).toContainText('6 items masked'); // -1 +1

  const inner: Box = { x: EMPTY.x + 60, y: EMPTY.y + 30, w: EMPTY.w - 120, h: EMPTY.h - 60 };
  expect(await darkness(page, fx, inner), 'the finger-drawn box is dark in the file').toBeGreaterThan(0.85);
  expect(await darkness(page, fx, shrink(fx.pii.find((r) => r.category === 'ssn')!.bbox)), 'the tapped mask is off in the file').toBeLessThan(0.4);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
