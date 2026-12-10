// Phase 3.5: everyday photos. The scene is drawn (scripts/make-fixtures-scene.mjs): several faces at different
// sizes (the public-domain Mona Lisa on posters), a car with an invented number plate, and a shop board with a
// small invented phone number. Checks the photo mode end to end, against the production build.
import fs from 'node:fs';
import { test, expect } from './fixtures';
import { downloadOutput, fixture, maskFile, measure, shrink } from './helpers';
import { HEAVY } from './timing';

test('a street scene: every face, the number plate and the small phone number are masked, the shop name is not', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  const fx = fixture('street-scene');
  await page.goto('/');
  const out = await maskFile(page, fx.path);
  console.log('street-scene ->', out.summary);
  await expect(page.getByTestId('photo-mode')).toBeVisible();
  expect(out.summary).toContain('Face 3');
  expect(out.summary).toMatch(/Number plate 1\b/);
  expect(out.summary).toMatch(/Phone 1\b/);

  const faces = fx.pii.filter((r) => r.category === 'face').map((r) => shrink(r.bbox, 0.1, 0.1));
  const plate = fx.pii.filter((r) => r.category === 'vehicle_plate').map((r) => shrink(r.bbox, 0.1, 0.2));
  const phone = fx.pii.filter((r) => r.category === 'phone').map((r) => shrink(r.bbox, 0.02, 0.2));
  const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };
  const res = await measure(page, { bytes: out.bytes, mime: fx.mime }, [...faces, ...plate, ...phone, ...fx.keep.map((k) => k.bbox)], original);
  const dark = res.stats.map((s) => s.dark);
  faces.forEach((_, i) => expect.soft(dark[i], `face ${i} is masked`).toBeGreaterThan(0.85));
  expect.soft(dark[faces.length], 'number plate is masked').toBeGreaterThan(0.85);
  expect.soft(dark[faces.length + 1], 'phone number on the sign is masked').toBeGreaterThan(0.85);
  fx.keep.forEach((k, i) => expect.soft(res.stats[faces.length + 2 + i].diff, `${k.label} is unchanged`).toBeLessThan(6));

  // the photo-only models were fetched from our origin, on demand
  for (const name of ['yunet.onnx', 'plate-detector.onnx', 'ppocr-det.onnx', 'ppocr-rec.onnx']) expect(requested, name).toContain(`/vision/${name}`);
});

test('Double-check finds nothing left in a masked photo', async ({ page }) => {
  await page.goto('/');
  await maskFile(page, fixture('street-scene').path);
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  await expect(panel).toContainText('No personal info found in the output');
});

test('Double-check finds a number plate that was left unmasked, and "Mask these too" covers it', async ({ page }) => {
  const fx = fixture('street-scene');
  await page.addInitScript(() => localStorage.setItem('maskmango.settings.v1', JSON.stringify({ categories: { vehicle_plate: false } })));
  await page.goto('/');
  const first = await maskFile(page, fx.path);
  expect(first.chips.join(' ')).not.toContain('Number plate');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Vehicle number plates').check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Double-check' }).click();
  const panel = page.getByTestId('verify');
  await expect(panel).toHaveAttribute('data-status', 'done', { timeout: HEAVY });
  await expect(panel).toContainText(/Number plate/);
  await panel.getByRole('button', { name: 'Mask these too' }).click();
  await expect(panel).toContainText(/Added \d+ masks?/);
  const fixed = await downloadOutput(page);
  const [plate] = fx.pii.filter((r) => r.category === 'vehicle_plate');
  const res = await measure(page, { bytes: fixed.bytes, mime: fx.mime }, [shrink(plate.bbox, 0.1, 0.2)]);
  expect(res.stats[0].dark, 'number plate is masked now').toBeGreaterThan(0.85);
});

test('an ID card is a document: no photo mode, and the plate and small-text models are not fetched', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await page.goto('/');
  await maskFile(page, fixture('aadhaar-qr-front').path);
  await expect(page.getByTestId('photo-mode')).toHaveCount(0);
  expect(requested.filter((p) => /plate-detector|ppocr/.test(p))).toEqual([]);
});
