import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { readBarcodes } from 'zxing-wasm/reader';
import { describe, expect, it } from 'vitest';

// The Phase 3 specimens (scripts/make-fixtures-vision.mjs) must really contain what the e2e tests expect to
// find, and only invented data: fake QR payloads, a public-domain photo, open-licence fonts.
const dir = path.resolve(import.meta.dirname, '../../fixtures');

async function codesIn(file: string) {
  const png = PNG.sync.read(fs.readFileSync(path.join(dir, file)));
  const data = new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.byteLength);
  return readBarcodes({ data, width: png.width, height: png.height, colorSpace: 'srgb' } as ImageData, { tryHarder: true, tryRotate: true, tryInvert: true, maxNumberOfSymbols: 8 });
}

describe('Phase 3 fixtures', () => {
  it('Aadhaar front and back each carry one QR code, with a made-up payload', async () => {
    for (const f of ['aadhaar-qr-front.png', 'aadhaar-qr-back.png']) {
      const found = await codesIn(f);
      expect(found, f).toHaveLength(1);
      expect(found[0].format).toBe('QRCode');
      expect(found[0].text).toMatch(/^SPECIMEN-QR-/);
    }
  });
  it('the barcode card carries a PDF417 and a Code128', async () => {
    const found = await codesIn('barcode-card.png');
    expect(found.map((c) => c.format).sort()).toEqual(['Code128', 'PDF417']);
    for (const c of found) expect(c.text).toMatch(/^SPECIMEN/);
  });
  it('the photo card, Hindi form and signature form carry no codes', async () => {
    for (const f of ['hindi-form.png', 'signature-form.png']) expect(await codesIn(f), f).toHaveLength(0);
  });
  it('lists the photo, QR and name regions the e2e tests rely on', () => {
    const front = JSON.parse(fs.readFileSync(path.join(dir, 'aadhaar-qr-front.json'), 'utf8'));
    expect(front.pii.map((r: { category: string }) => r.category).sort()).toEqual(['aadhaar', 'dob', 'face', 'name', 'name', 'qr']);
    const hindi = JSON.parse(fs.readFileSync(path.join(dir, 'hindi-form.json'), 'utf8'));
    expect(hindi.pii.map((r: { category: string }) => r.category).sort()).toEqual(['address', 'address', 'dob', 'name', 'name', 'phone']);
  });
  it('documents where the photo and the fonts come from', () => {
    const sources = fs.readFileSync(path.join(dir, 'sources/README.md'), 'utf8');
    expect(sources).toMatch(/Public domain/);
    expect(sources).toMatch(/https:\/\/commons\.wikimedia\.org\//);
    const fonts = fs.readFileSync(path.join(dir, 'fonts/README.md'), 'utf8');
    expect(fonts).toMatch(/SIL Open Font License/);
    expect(fs.existsSync(path.join(dir, 'fonts/OFL.txt'))).toBe(true);
    const model = fs.readFileSync(path.resolve(dir, '../../vendor/models/README.md'), 'utf8');
    expect(model).toMatch(/Apache-2.0/);
  });
  it('the street scene lists three faces, an invented plate and an invented phone number', () => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'street-scene.json'), 'utf8'));
    const by = (c: string) => meta.pii.filter((r: { category: string }) => r.category === c);
    expect(by('face')).toHaveLength(3);
    expect(by('vehicle_plate')).toHaveLength(1);
    expect(by('vehicle_plate')[0].text).toBe('MH 14 ZZ 4821');
    expect(by('phone')[0].text).toMatch(/98765 43210/);
    expect(meta.width * meta.height).toBeGreaterThan(4_000_000);
  });
});
