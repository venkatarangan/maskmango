// Regression tests for the Phase 2 review findings: a download that never leaves out a late edit, taps and
// drags that do what they look like, Undo that shows where it acted, live-region announcements, keyboard drawing.
import type { Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { test, expect } from './fixtures';
import { downloadOutput, fixture, measure, shrink, waitForDraw, waitForPrepared, type Box, type Fixture, randomName } from './helpers';
import { HEAVY, scaled } from './timing';

test.beforeEach(async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 1300 });
});

async function open(page: Page, fx: { path: string }) {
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
const announcer = (page: Page) => page.getByTestId('announcer');

async function onScreen(page: Page, fx: Fixture, b: Box): Promise<Box> {
  const s = (await page.getByTestId('stage').boundingBox())!;
  const k = s.width / fx.width!;
  return { x: s.x + b.x * k, y: s.y + b.y * k, w: b.w * k, h: b.h * k };
}
async function dragScreen(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 });
  await page.mouse.move(x1, y1, { steps: 4 });
  await page.mouse.up();
}
const EMPTY: Box = { x: 1150, y: 300, w: 400, h: 120 };

/**
 * Makes encoding slow and counts it, so races can be set up exactly: `__encode.started` says a build is
 * under way, `max` is the most encodes that ever overlapped. The delay is 0 until the test raises it.
 */
async function slowEncoder(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __encode: { started: number; running: number; max: number; delay: number } };
    w.__encode = { started: 0, running: 0, max: 0, delay: 0 };
    const wrap = (proto: object, name: string) => {
      const orig = (proto as Record<string, (...a: unknown[]) => Promise<Blob>>)[name];
      (proto as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
        const e = w.__encode;
        if (!e.delay) return orig.apply(this, args);
        e.started++;
        e.running++;
        e.max = Math.max(e.max, e.running);
        return new Promise<Blob>((res, rej) => setTimeout(() => orig.apply(this, args).then(res, rej).finally(() => e.running--), e.delay));
      };
    };
    if (typeof OffscreenCanvas !== 'undefined') wrap(OffscreenCanvas.prototype, 'convertToBlob');
  });
}
const setDelay = (page: Page, delay: number) => page.evaluate((d) => ((window as unknown as { __encode: { delay: number; started: number } }).__encode.delay = d), delay);
const encodes = (page: Page) => page.evaluate(() => (window as unknown as { __encode: { started: number; max: number } }).__encode);

// ---- 1: an edit made while "Preparing..." is in the file ----

test('an edit made while the file is being prepared is in the download (un-mask during Preparing)', async ({ page }) => {
  await slowEncoder(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  const ssn = shrink(fx.pii.find((r) => r.category === 'ssn')!.bbox);
  await startEditing(page);
  await setDelay(page, 700);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download/ }).click();
  await expect(page.getByRole('button', { name: /Preparing/ })).toBeVisible();
  await maskButton(page, 'SSN 1').click(); // switched off while the file is being written
  await expect(page.getByRole('button', { name: /Updating/ })).toBeVisible();
  const file = await downloaded;
  const bytes = (await import('node:fs')).readFileSync(await file.path());
  const m = await measure(page, { bytes, mime: fx.mime }, [ssn]);
  expect(m.stats[0].dark, 'the SSN was un-masked before the file was delivered, so it is readable in it').toBeLessThan(0.4);
});

test('an edit made while the file is being prepared is in the download (re-mask during Preparing)', async ({ page }) => {
  await slowEncoder(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  const ssn = shrink(fx.pii.find((r) => r.category === 'ssn')!.bbox);
  await startEditing(page);
  await maskButton(page, 'SSN 1').click(); // un-masked first
  await waitForDraw(page);
  await setDelay(page, 700);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download/ }).click();
  await expect(page.getByRole('button', { name: /Preparing/ })).toBeVisible();
  await maskButton(page, 'SSN 1').click(); // masked again while the (un-masked) file is being written
  const file = await downloaded;
  const bytes = (await import('node:fs')).readFileSync(await file.path());
  const m = await measure(page, { bytes, mime: fx.mime }, [ssn]);
  expect(m.stats[0].dark, 'the SSN is masked on screen, so it is masked in the file').toBeGreaterThan(0.85);
});

test('background builds: one at a time, and a build overtaken by an edit is not kept', async ({ page }) => {
  await slowEncoder(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  await setDelay(page, 600);
  await maskButton(page, 'SSN 1').click();
  await expect.poll(async () => (await encodes(page)).started, { timeout: scaled(15_000) }).toBeGreaterThan(0); // the background build is under way
  await maskButton(page, 'Phone 1').click(); // overtakes it
  await waitForPrepared(page);
  expect((await encodes(page)).max).toBe(1);
  const ssn = shrink(fx.pii.find((r) => r.category === 'ssn')!.bbox);
  const phone = shrink(fx.pii.find((r) => r.category === 'phone')!.bbox);
  await setDelay(page, 0);
  const m = await measure(page, { bytes: (await downloadOutput(page)).bytes, mime: fx.mime }, [ssn, phone]);
  expect(m.stats[0].dark).toBeLessThan(0.4);
  expect(m.stats[1].dark).toBeLessThan(0.4);
});

// ---- 7: Share ----

async function mockShare(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: { active: boolean; name: string; type: string; size: number }[] };
    w.__shared = [];
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        const f = data.files![0];
        w.__shared.push({ active: navigator.userActivation.isActive, name: f.name, type: f.type, size: f.size });
      },
    });
  });
}
const shared = (page: Page) => page.evaluate(() => (window as unknown as { __shared: { active: boolean; name: string; type: string; size: number }[] }).__shared);

test('Share with the file already built shares at once, in the tap', async ({ page }) => {
  await mockShare(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  await waitForPrepared(page);
  await page.getByRole('button', { name: 'Share' }).click();
  await expect.poll(async () => (await shared(page)).length).toBe(1);
  const [s] = await shared(page);
  expect(s.active).toBe(true);
  expect(s.name).toMatch(randomName('webp'));
  expect(s.size).toBeGreaterThan(1000);
  await expect(page.getByRole('button', { name: 'Share now' })).toHaveCount(0);
});

test('Share after an edit builds first, then offers "Share now" (a fresh tap) instead of failing', async ({ page }) => {
  await slowEncoder(page);
  await mockShare(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  await maskButton(page, 'SSN 1').click();
  await setDelay(page, 500);
  await page.getByRole('button', { name: 'Share', exact: true }).click(); // the file for this edit is not built yet
  await expect(page.getByRole('button', { name: /Preparing/ })).toBeVisible();
  expect(await shared(page)).toHaveLength(0);
  const now = page.getByRole('button', { name: 'Share now' });
  await expect(now).toBeVisible();
  expect(await shared(page)).toHaveLength(0); // nothing shared without the second tap
  await now.click();
  await expect.poll(async () => (await shared(page)).length).toBe(1);
  expect((await shared(page))[0].active).toBe(true);
});

test('"Share now" is dropped when the masks change after it was built', async ({ page }) => {
  await slowEncoder(page);
  await mockShare(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  await maskButton(page, 'SSN 1').click();
  await setDelay(page, 300);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Share now' })).toBeVisible();
  await maskButton(page, 'Phone 1').click();
  await expect(page.getByRole('button', { name: 'Share now' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
});

// ---- 2 and 3: pointers ----

test('mouse: a click 3 px outside a mask does not toggle it; a click inside does', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse only');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  const btn = maskButton(page, 'SSN 1');
  const bb = (await btn.boundingBox())!;
  await page.mouse.click(bb.x - 3, bb.y + bb.height / 2);
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height + 3);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(bb.x + 2, bb.y + bb.height / 2);
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

test('a drag that starts on a mask draws a box and leaves that mask as it was', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse only');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  const name = maskButton(page, 'Name 1');
  const bb = (await name.boundingBox())!;
  await dragScreen(page, bb.x + 10, bb.y + bb.height / 2, bb.x + bb.width + 150, bb.y + bb.height + 90);
  await expect(maskButton(page, 'Drawn box 1')).toBeVisible();
  await expect(name).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('summary')).toContainText('7 items masked');
});

test('a wiggle of more than 6 px inside a mask is a drag, not a tap: nothing toggles, and a thin one draws nothing', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse only');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  const name = maskButton(page, 'Name 1');
  const bb = (await name.boundingBox())!;
  await page.mouse.move(bb.x + 10, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + 60, bb.y + bb.height / 2 + 2, { steps: 4 });
  await page.mouse.up();
  await expect(name).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Drawn box/ })).toHaveCount(0);
  // a movement within the threshold is still a tap
  await page.mouse.move(bb.x + 10, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + 13, bb.y + bb.height / 2 + 1);
  await page.mouse.up();
  await expect(name).toHaveAttribute('aria-pressed', 'false');
});

test('phone: a finger tap a few pixels outside a thin mask still hits it @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await edit(page).tap();
  const btn = maskButton(page, 'SSN 1');
  await btn.scrollIntoViewIfNeeded();
  const bb = (await btn.boundingBox())!;
  await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height + 3);
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

// ---- 8: two fingers pan and pinch instead of drawing ----

test('phone: two fingers scroll and zoom the preview in Edit mode instead of drawing @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await edit(page).tap();
  await expect(edit(page)).toHaveText('Commit');
  await page.getByRole('button', { name: 'Zoom in' }).tap();
  await page.getByRole('button', { name: 'Zoom in' }).tap();
  await expect(page.getByTestId('zoom')).toHaveText('200%');
  const viewport = page.getByTestId('viewport');
  await viewport.scrollIntoViewIfNeeded();
  const vb = (await viewport.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const pts = (list: [number, number][]) => list.map(([x, y], i) => ({ x: Math.round(x), y: Math.round(y), id: i + 1 }));
  const cx = vb.x + vb.width / 2;
  const cy = vb.y + Math.min(vb.height, 300) / 2;

  // pan: both fingers move left together
  const scrollBefore = await viewport.evaluate((el) => el.scrollLeft);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts([[cx - 30, cy], [cx + 30, cy]]) });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts([[cx - 30 - i * 15, cy], [cx + 30 - i * 15, cy]]) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(scrollBefore + 40);

  // pinch: fingers move apart
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts([[cx - 30, cy], [cx + 30, cy]]) });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts([[cx - 30 - i * 10, cy], [cx + 30 + i * 10, cy]]) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => Number.parseInt((await page.getByTestId('zoom').innerText()).replace('%', ''), 10)).toBeGreaterThan(250);

  // and no box was drawn by either gesture
  await expect(page.getByRole('button', { name: /Drawn box/ })).toHaveCount(0);
  await expect(page.getByTestId('summary')).toContainText('6 items masked');
});

// ---- 4: Undo shows where it happened ----

async function threePagePdf(): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Page ${i + 1} of a specimen report. Nothing personal on this line.`, { x: 40, y: 780, size: 12, font });
    if (i === 2) p.drawText('Email: test.person@example.com', { x: 40, y: 740, size: 12, font });
  }
  return { name: 'three-pages.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

test('Undo and Redo go to the page they act on, highlight the box and say what they did', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard');
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(await threePagePdf());
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: HEAVY });
  await startEditing(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Page 3 of 3')).toBeVisible();
  await maskButton(page, 'Email 1').click();
  await expect(announcer(page)).toHaveText('Email is now shown, not masked on page 3');
  await page.getByRole('button', { name: 'Previous page' }).click();
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect(page.getByText('Page 1 of 3')).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect(page.getByText('Page 3 of 3')).toBeVisible(); // taken to the page the change was on
  await expect(announcer(page)).toHaveText('Undid: showed Email on page 3');
  await expect(page.locator('.flash').first()).toBeVisible(); // and the box is highlighted for a moment
  await expect(page.locator('.flash')).toHaveCount(0, { timeout: scaled(10_000) });

  await page.getByRole('button', { name: 'Previous page' }).click();
  await page.keyboard.press('Control+Shift+Z');
  await expect(page.getByText('Page 3 of 3')).toBeVisible();
  await expect(announcer(page)).toHaveText('Redid: showed Email on page 3');
});

// ---- 5: the "Added N masks" line does not outlive the change ----

test('"Added 1 mask" goes away when the masks change again', async ({ page }) => {
  const fx = fixture('ssn-form');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Email address').uncheck();
  await page.keyboard.press('Escape');
  await open(page, fx);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Email address').check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await panel.getByRole('button', { name: 'Mask these too' }).click({ timeout: HEAVY });
  await expect(panel).toContainText(/Added \d+ masks?/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(panel).not.toContainText(/Added \d+ masks?/);
  await expect(panel).not.toContainText('Your download now includes');
});

// ---- 9: accessibility ----

test('no focusable control is hidden from assistive technology; multi-line masks have one button', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  const bad = await page.getByTestId('overlay').evaluate((o) => [...o.querySelectorAll('[aria-hidden="true"]')].filter((el) => el.matches('button, [tabindex], a[href], input') || el.querySelector('button, [tabindex], a[href], input')).length);
  expect(bad).toBe(0);
  await expect(maskButton(page, 'Address 1')).toHaveCount(1); // the address spans two lines: one control...
  await expect(page.locator('.mask-box.part')).toHaveCount(1); // ...and the second line is drawn only
  // tapping the second line toggles the whole address, as before
  const part = (await page.locator('.mask-box.part').boundingBox())!;
  await page.mouse.click(part.x + part.width / 2, part.y + part.height / 2);
  await expect(maskButton(page, 'Address 1')).toHaveAttribute('aria-pressed', 'false');
});

test('announcements for toggle, draw, delete; focus moves on sensibly after the x', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  await maskButton(page, 'SSN 1').click();
  await expect(announcer(page)).toHaveText('SSN is now shown, not masked on page 1');
  await maskButton(page, 'SSN 1').click();
  await expect(announcer(page)).toHaveText('SSN is now masked on page 1');
  const s = await onScreen(page, fx, EMPTY);
  await dragScreen(page, s.x, s.y, s.x + s.w, s.y + s.h);
  await expect(announcer(page)).toHaveText('Drawn box added on page 1');
  await dragScreen(page, s.x + 20, s.y + s.h + 40, s.x + s.w - 20, s.y + s.h + 100);
  await expect(maskButton(page, 'Drawn box 2')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Drawn box 1' }).focus();
  await page.keyboard.press('Enter');
  await expect(announcer(page)).toHaveText('Drawn box deleted on page 1');
  // focus is on a mask button, not lost with the deleted x
  await expect(page.locator(':focus')).toHaveClass(/mask-box/);
  // Delete from the keyboard on the last drawn box: focus stays inside the page controls
  await maskButton(page, 'Drawn box 1').focus();
  await page.keyboard.press('Delete');
  await expect(maskButton(page, 'Drawn box 1')).toHaveCount(0);
  await expect(page.locator(':focus')).toHaveClass(/mask-box|overlay/);
});

test('keyboard drawing: N starts a box, arrows move it, Shift+arrows resize it, Enter keeps it, Escape cancels', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop');
  const fx = fixture('ssn-form');
  await open(page, fx);
  await startEditing(page);
  await page.keyboard.press('n');
  const draft = page.getByTestId('key-draft');
  await expect(draft).toBeVisible();
  await expect(announcer(page)).toContainText('New box');
  const b0 = (await draft.boundingBox())!;
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const b1 = (await draft.boundingBox())!;
  expect(b1.x - b0.x).toBeCloseTo(16, 0);
  expect(b1.y - b0.y).toBeCloseTo(8, 0);
  expect(b1.width).toBeCloseTo(b0.width, 0);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  const b2 = (await draft.boundingBox())!;
  expect(b2.x).toBeCloseTo(b1.x, 0);
  expect(b2.width - b1.width).toBeCloseTo(8, 0);
  expect(b2.height - b1.height).toBeCloseTo(8, 0);
  await page.keyboard.press('Enter');
  await expect(draft).toHaveCount(0);
  const box = maskButton(page, 'Drawn box 1');
  await expect(box).toBeVisible();
  await expect(announcer(page)).toHaveText('Drawn box added on page 1');
  const bb = (await box.boundingBox())!;
  expect(bb.x).toBeCloseTo(b2.x, 0);
  expect(bb.width).toBeCloseTo(b2.width, 0);
  await expect(page.getByTestId('summary')).toContainText('7 items masked');

  await page.keyboard.press('n');
  await expect(draft).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(draft).toHaveCount(0);
  await expect(announcer(page)).toHaveText('Box cancelled.');
  await expect(page.getByTestId('summary')).toContainText('7 items masked');
  // and the keyboard-drawn box is masked in the file
  const file = await downloadOutput(page);
  const k = fx.width! / (await page.getByTestId('stage').boundingBox())!.width;
  const st = (await page.getByTestId('stage').boundingBox())!;
  const inner: Box = { x: (bb.x - st.x) * k + 6, y: (bb.y - st.y) * k + 6, w: bb.width * k - 12, h: bb.height * k - 12 };
  expect((await measure(page, { bytes: file.bytes, mime: fx.mime }, [inner])).stats[0].dark).toBeGreaterThan(0.85);
});

// ---- 6: phones do not build in the background while editing ----

test('phone: no background build while Edit mode is on; it starts when Edit is left @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await slowEncoder(page);
  const fx = fixture('ssn-form');
  await open(page, fx);
  await setDelay(page, 50);
  await edit(page).tap();
  await maskButton(page, 'SSN 1').scrollIntoViewIfNeeded();
  await maskButton(page, 'SSN 1').tap();
  await expect(page.getByTestId('summary')).toContainText('5 items masked');
  await page.waitForTimeout(2600); // longer than the 1.5 s debounce: it would have started by now
  expect((await encodes(page)).started).toBe(0);
  await expect(page.getByTestId('actions')).toHaveAttribute('data-prepared', 'false');
  await edit(page).tap();
  await waitForPrepared(page);
  expect((await encodes(page)).started).toBeGreaterThan(0);
});
