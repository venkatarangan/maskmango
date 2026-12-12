// Text a digital PDF page shows but its text layer does not hold (typed annotations, text drawn as shapes), and the
// choice of download name.
import { PDFDocument, PDFName, PDFString, rgb, StandardFonts } from 'pdf-lib';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { downloadOutput, maskFile, randomName } from './helpers';

async function hiddenTextPdf(page: Page): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Specimen statement for testing only. All values here are invented.', { x: 40, y: 780, size: 12, font });

  const note = 'Email: typed.note@example.org';
  const ap = doc.context.stream(`BT /F1 13 Tf 2 8 Td (${note}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 500, 26], Resources: { Font: { F1: font.ref } } });
  const annot = doc.context.obj({ Type: 'Annot', Subtype: 'FreeText', Rect: [40, 640, 540, 666], Contents: PDFString.of(note), DA: PDFString.of('/F1 13 Tf 0 g'), F: 4, AP: { N: doc.context.register(ap) } });
  p.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));

  // "outlined" text: the glyphs of a canvas drawing, written into the page as filled rectangles
  const runs = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 80;
    const x = c.getContext('2d')!;
    x.font = '52px sans-serif';
    x.fillText('Email: drawn.shape@example.net', 4, 58);
    const a = x.getImageData(0, 0, c.width, c.height).data;
    const out: number[][] = [];
    for (let y = 0; y < c.height; y++) {
      let s = -1;
      for (let i = 0; i <= c.width; i++) {
        const on = i < c.width && a[(y * c.width + i) * 4 + 3] > 110;
        if (on && s < 0) s = i;
        if (!on && s >= 0) {
          out.push([s, y, i - s]);
          s = -1;
        }
      }
    }
    return out;
  });
  const k = 0.22; // about 11 pt
  for (const [x, y, w] of runs) p.drawRectangle({ x: 40 + x * k, y: 580 - y * k, width: w * k, height: k * 1.05, color: rgb(0, 0, 0) });
  return Buffer.from(await doc.save());
}

test('typed annotations and text drawn as shapes are read and masked', async ({ page }) => {
  await page.goto('/');
  const out = await maskFile(page, { name: 'statement.pdf', mimeType: 'application/pdf', buffer: await hiddenTextPdf(page) });
  expect(out.summary).toContain('Email 2');
});

test('the download name is random, and the original name comes back when that is switched off', async ({ page }) => {
  await page.goto('/');
  const file = await hiddenTextPdf(page);
  const out = await maskFile(page, { name: 'Ravi ABCPK1234F.pdf', mimeType: 'application/pdf', buffer: file });
  expect(out.filename).toMatch(randomName('pdf'));
  await expect(page.locator('.filename')).toHaveText(out.filename);
  expect((await downloadOutput(page)).filename, 'one name per result').toBe(out.filename);
  await page.getByLabel('Random file name').uncheck();
  expect((await downloadOutput(page)).filename).toBe('Ravi ABCPK1234F-masked.pdf');
});
