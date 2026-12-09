import fs from 'node:fs';
import { test, expect } from './fixtures';
import { fixture, maskFile, measure, shrink } from './helpers';

const IMAGES = ['aadhaar-front', 'aadhaar-back', 'pan', 'passport', 'ssn-form'];

for (const name of IMAGES) {
  test(`masks the personal data on ${name} and keeps the rest`, async ({ page }) => {
    const fx = fixture(name);
    await page.goto('/');
    const out = await maskFile(page, fx.path);
    console.log(name, '->', out.summary);

    // same format, new name
    const ext = fx.file.split('.').pop()!;
    expect(out.filename).toBe(`${fx.file.replace(/\.[^.]+$/, '')}-masked.${ext}`);
    const magic = out.bytes.subarray(0, 12).toString('latin1');
    if (fx.mime === 'image/png') expect(out.bytes.subarray(1, 4).toString()).toBe('PNG');
    if (fx.mime === 'image/jpeg') expect(out.bytes[0]).toBe(0xff);
    if (fx.mime === 'image/webp') expect(magic.startsWith('RIFF') && magic.endsWith('WEBP')).toBe(true);

    const original = { bytes: fs.readFileSync(fx.path), mime: fx.mime };
    const res = await measure(page, { bytes: out.bytes, mime: fx.mime }, [...fx.pii.map((r) => shrink(r.bbox)), ...fx.keep.map((r) => r.bbox)], original);
    expect(res.width).toBe(fx.width);
    const piiStats = res.stats.slice(0, fx.pii.length);
    const keepStats = res.stats.slice(fx.pii.length);
    fx.pii.forEach((r, i) => expect.soft(piiStats[i].dark, `${r.category} "${r.text}" is masked`).toBeGreaterThan(0.85));
    fx.keep.forEach((r, i) => expect.soft(keepStats[i].diff, `${r.label} is unchanged`).toBeLessThan(fx.mime === 'image/png' ? 0.5 : 6));
  });
}
