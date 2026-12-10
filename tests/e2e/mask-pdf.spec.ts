import fs from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { test, expect } from './fixtures';
import { fixture, inspectPdf, maskFile, measure, pdfPageImages, shrink, type Box } from './helpers';
import { HEAVY } from './timing';

/** Checks a masked PDF against the fixture's sidecar: format, no text, no metadata, regions masked. */
async function checkPdf(page: import('@playwright/test').Page, name: string, expectedDpi: number) {
  const fx = fixture(name);
  await page.goto('/');
  const out = await maskFile(page, fx.path);
  console.log(name, '->', out.summary);

  expect(out.filename).toBe(`${fx.file.replace(/\.pdf$/, '')}-masked.pdf`);
  expect(out.bytes.subarray(0, 5).toString()).toBe('%PDF-');

  const info = await inspectPdf(out.bytes);
  expect(info.pages).toBe(fx.pages ?? 1);
  expect(info.textItems, 'no text layer').toBe(0);
  expect(info.text.trim()).toBe('');
  expect(info.annotations).toBe(0);
  expect(info.attachments).toBe(0);
  expect(info.hasXmp).toBe(false);
  expect(info.info.Title).toBeUndefined();
  expect(info.info.Author).toBeUndefined();
  expect(info.info.Subject).toBeUndefined();
  expect(info.info.Keywords).toBeUndefined();
  expect(info.info.CreationDate).toBeUndefined();
  expect(info.info.ModDate).toBeUndefined();
  expect(info.info.Producer).toBe('MaskMango');
  expect(info.info.Creator).toBe('MaskMango');
  const raw = out.bytes.toString('latin1');
  for (const secret of [fx.sourceMetadata?.title, fx.sourceMetadata?.author, 'Source Author']) if (secret) expect(raw).not.toContain(secret);

  const pages = await pdfPageImages(out.bytes);
  const p0 = pages[0];
  expect([p0.widthPt, p0.heightPt]).toEqual(fx.pageSizePt);
  expect(Math.abs(p0.widthPx - (p0.widthPt * expectedDpi) / 72), `raster width for ${expectedDpi} DPI`).toBeLessThanOrEqual(2);

  const k = p0.widthPx / p0.widthPt;
  const px = (b: Box): Box => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k });
  const res = await measure(page, { bytes: p0.jpeg, mime: 'image/jpeg' }, [...fx.pii.map((r) => shrink(px(r.bbox))), ...fx.keep.map((r) => px(r.bbox))]);
  fx.pii.forEach((r, i) => expect.soft(res.stats[i].dark, `${r.category} "${r.text}" is masked`).toBeGreaterThan(0.85));
  fx.keep.forEach((r, i) => expect.soft(res.stats[fx.pii.length + i].dark, `${r.label} is still readable`).toBeLessThan(0.45));
  return { out, info };
}

test('digital payslip: text layer read, data masked, output flattened (150 DPI)', async ({ page }) => {
  const { out } = await checkPdf(page, 'payslip', 150);
  for (const c of ['Name', 'PAN', 'Phone', 'Email', 'Address']) expect(out.summary).toContain(c);
});

test('scanned PDF: OCR reads the picture and the page keeps its original DPI', async ({ page }) => {
  const fx = fixture('scanned-aadhaar');
  const { out } = await checkPdf(page, 'scanned-aadhaar', (fx as unknown as { effectiveDpi: number }).effectiveDpi);
  expect(out.summary).toContain('Aadhaar');
});

test('multi-page PDF: every page is processed and the page count and sizes are kept', async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sizes: [number, number][] = [[595, 842], [612, 792], [300, 400]];
  sizes.forEach(([w, h], i) => {
    const p = doc.addPage([w, h]);
    p.drawText(`Page ${i + 1} of a specimen report. Nothing personal here, only ordinary words to read.`, { x: 20, y: h - 40, size: 11, font });
    if (i === 1) p.drawText('Email: test.person@example.com', { x: 20, y: h - 70, size: 11, font });
  });
  await page.goto('/');
  const out = await maskFile(page, { name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  expect(out.summary).toContain('Email 1');
  const images = await pdfPageImages(out.bytes);
  expect(images.map((i) => [i.widthPt, i.heightPt])).toEqual(sizes);
  expect((await inspectPdf(out.bytes)).textItems).toBe(0);
  await expect(page.getByText('Page 1 of 3')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Page 2 of 3')).toBeVisible();
});

test('password-protected PDF asks for the password, rejects a wrong one, then works', async ({ page }) => {
  const fx = fixture('password-payslip') as unknown as { path: string; password: string };
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  const dialog = page.getByRole('dialog', { name: 'This PDF is password-protected' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Password').fill('not the password');
  await dialog.getByRole('button', { name: 'Open' }).click();
  await expect(dialog.getByRole('alert')).toContainText('did not work');
  await dialog.getByLabel('Password').fill(fx.password);
  await dialog.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: HEAVY });
  // the password is not kept anywhere in the page
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('specimen');
});

test('cancelling the password prompt returns to the start with a message', async ({ page }) => {
  const fx = fixture('password-payslip');
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fx.path);
  const dialog = page.getByRole('dialog', { name: 'This PDF is password-protected' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alert')).toContainText('password is needed');
  await expect(page.getByRole('heading', { name: 'Drop a photo or PDF here' })).toBeVisible();
});

test('a PDF over the page limit is refused in plain words', async ({ page }) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 51; i++) doc.addPage([100, 100]);
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'long.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await expect(page.getByRole('alert')).toContainText('51 pages');
  await expect(page.getByRole('alert')).toContainText('limit is 50');
});

test('a file that is not really a PDF gets a clear message', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('this is not a pdf at all') });
  await expect(page.getByRole('alert')).toContainText(/not a valid PDF|could not be opened/);
});

const PROSE = 'Application summary for the specimen office. Nothing here is personal, only ordinary words to read.';

test('digital PDF with a pasted ID picture: the picture is read with OCR even though it is under a quarter of the page', async ({ page }) => {
  const fx = fixture('aadhaar-front');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText(PROSE, { x: 20, y: 760, size: 10, font });
  const png = await doc.embedPng(fs.readFileSync(fx.path));
  const placed = { x: 100, y: 300, width: 400, height: 252 }; // 21% of the page: below the 25% "scan" threshold
  pg.drawImage(png, placed);
  await page.goto('/');
  const out = await maskFile(page, { name: 'with-picture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  expect(out.summary).toContain('Aadhaar');
  const [p0] = await pdfPageImages(out.bytes);
  const k = p0.widthPx / p0.widthPt;
  const f = placed.width / fx.width!;
  const toPx = (b: Box): Box => ({ x: (placed.x + b.x * f) * k, y: (792 - placed.y - placed.height + b.y * f) * k, w: b.w * f * k, h: b.h * f * k });
  const regions = fx.pii.filter((r) => r.category === 'aadhaar' || r.category === 'name');
  const res = await measure(page, { bytes: p0.jpeg, mime: 'image/jpeg' }, regions.map((r) => shrink(toPx(r.bbox))));
  regions.forEach((r, i) => expect.soft(res.stats[i].dark, `${r.category} in the picture is masked`).toBeGreaterThan(0.85));
});

test('filled PDF form: values typed into form fields are masked', async ({ page }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText(PROSE, { x: 20, y: 760, size: 10, font });
  pg.drawText('Applicant ID', { x: 40, y: 690, size: 11, font });
  const field = doc.getForm().createTextField('applicant.id');
  field.setText('2345 6789 0124'); // the synthetic Aadhaar number of the fixtures
  const rect = { x: 150, y: 680, width: 220, height: 24 };
  field.addToPage(pg, { ...rect, borderWidth: 1, font });
  await page.goto('/');
  const out = await maskFile(page, { name: 'form.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  expect(out.summary).toContain('Aadhaar 1');
  const [p0] = await pdfPageImages(out.bytes);
  const k = p0.widthPx / p0.widthPt;
  const box: Box = { x: (rect.x + 6) * k, y: (792 - rect.y - rect.height + 6) * k, w: 100 * k, h: (rect.height - 12) * k };
  const res = await measure(page, { bytes: p0.jpeg, mime: 'image/jpeg' }, [box]);
  expect(res.stats[0].dark, 'the typed value is masked in the output').toBeGreaterThan(0.85);
});
