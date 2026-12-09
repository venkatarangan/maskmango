import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verhoeffValid } from '../../src/core/detect/validators/verhoeff';
import { checkTd3Line2 } from '../../src/core/detect/validators/mrz-check';
import { ssnPlausible } from '../../src/core/detect/rules/ssn';

// The generated specimens must stay synthetic and carry valid checksums (see scripts/make-fixtures.mjs).
const dir = path.resolve(import.meta.dirname, '../fixtures');
const sidecars = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

describe('synthetic fixtures', () => {
  it('has a sidecar for every fixture file, and the file exists', () => {
    expect(sidecars.length).toBeGreaterThanOrEqual(8);
    for (const s of sidecars) {
      const meta = read(s);
      expect(fs.existsSync(path.join(dir, meta.file)), meta.file).toBe(true);
      expect(meta.pii.length, `${s} lists the personal data`).toBeGreaterThan(0);
      for (const r of meta.pii) expect(r.bbox.w * r.bbox.h).toBeGreaterThan(0);
    }
  });

  it('uses numbers with valid checksums and structure', () => {
    const numbers = sidecars.map(read).flatMap((m) => (m.numbers ? [m.numbers] : []));
    const aadhaar = new Set(numbers.map((n) => n.aadhaar).filter(Boolean));
    expect(aadhaar.size).toBeGreaterThan(0);
    for (const a of aadhaar) expect(verhoeffValid(a) && /^[2-9]\d{11}$/.test(a), a).toBe(true);
    const passport = read('passport.json').numbers;
    expect(passport.passport).toMatch(/^[A-PR-WY][1-9]\d{5}[1-9]$/);
    expect(passport.pan).toMatch(/^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/);
    const [l1, l2] = passport.mrz as string[];
    expect(l1).toHaveLength(44);
    expect(checkTd3Line2(l2)).toEqual({ checked: 5, valid: 5 });
    const ssn = read('ssn-form.json').numbers.ssn as string;
    const [a, g, s] = ssn.split('-');
    expect(ssnPlausible(a, g, s)).toBe(true);
    expect(read('aadhaar-front.json').numbers.pan).toMatch(/^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/);
  });
});
