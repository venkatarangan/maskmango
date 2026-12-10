// v0.5.2: pages that are NOT ID cards must not be treated as one. Each fixture (scripts/make-fixtures-misfires.mjs, invented
// data) used to trigger an ID-card rule: a gender word plus a date made an "Aadhaar front", a 12-digit order number was
// masked as an Aadhaar number, a ruled table of numbers was masked as a QR code, the names INDIRA and BARTH masked
// "INDIA" and "Birth". Here every region the page must keep readable stays unchanged, and only the personal data the page
// really holds (its "allow" categories) may be masked.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures';
import { maskFile, measure, shrink, type Fixture } from './helpers';

const dir = path.resolve(import.meta.dirname, '../fixtures/misfires');
const NAMES = ['survey', 'claim', 'clinic', 'order', 'payslip', 'delivery', 'table', 'passport-names'];

for (const name of NAMES) {
  test(`${name}: nothing is masked that is not personal data`, async ({ page }) => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')) as Fixture & { allow: string[] };
    const file = path.join(dir, meta.file);
    await page.goto('/');
    const out = await maskFile(page, file);
    console.log(`misfire ${name} ->`, out.summary);
    // the summary names what was masked: no QR code and no Aadhaar number on a page that has neither
    expect(out.summary, 'no QR code is invented').not.toMatch(/QR/i);
    if (!meta.allow.includes('aadhaar')) expect(out.summary, 'no Aadhaar number is invented').not.toMatch(/Aadhaar/i);
    for (const category of ['Phone', 'Date of birth', 'PAN', 'Name', 'Address', 'Passport']) {
      const key = { Phone: 'phone', 'Date of birth': 'dob', PAN: 'pan', Name: 'name', Address: 'address', Passport: 'passport' }[category]!;
      if (!meta.allow.includes(key)) expect(out.summary, `no ${category} is invented`).not.toContain(category);
    }
    const original = { bytes: fs.readFileSync(file), mime: meta.mime };
    const result = { bytes: out.bytes, mime: meta.mime };
    const keeps = meta.keep.filter((k) => k.bbox.w > 8 && k.bbox.h > 8);
    const { stats } = await measure(page, result, keeps.map((k) => shrink(k.bbox, 0.02, 0.15)), original);
    stats.forEach((s, i) => expect.soft(s.diff, `"${keeps[i].label}" stays readable`).toBeLessThan(2));
  });
}

test('passport-names: the real name and passport lines are still masked', async ({ page }) => {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'passport-names.json'), 'utf8')) as Fixture;
  await page.goto('/');
  const out = await maskFile(page, path.join(dir, meta.file));
  const { stats } = await measure(page, { bytes: out.bytes, mime: meta.mime }, meta.pii.map((r) => shrink(r.bbox, 0.05, 0.2)));
  stats.forEach((s, i) => expect.soft(s.dark, `${meta.pii[i].category} region ${i} is masked`).toBeGreaterThan(0.8));
});
