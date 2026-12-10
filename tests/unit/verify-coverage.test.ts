import { describe, expect, it } from 'vitest';
import { coverageWarnings, type CoverageItem } from '../../src/core/verify/coverage';

const m = (category: string, extra: Partial<CoverageItem> = {}): CoverageItem => ({ category, masked: true, ...extra });

describe('coverage warnings (fix 12)', () => {
  it('is quiet when every required field of an Aadhaar front is masked', () => {
    expect(coverageWarnings(['aadhaar-front'], [m('aadhaar'), m('name'), m('dob'), m('face')])).toEqual([]);
  });
  it('says what is missing, in the words of the person', () => {
    const w = coverageWarnings(['aadhaar-front'], [m('name'), m('dob'), m('face')]);
    expect(w).toHaveLength(1);
    expect(w[0].text).toBe('This looks like an Aadhaar card, but no Aadhaar number was masked. Please check, and draw a box if needed.');
    expect(w[0].missing).toEqual(['Aadhaar number']);
  });
  it('lists several missing fields', () => {
    const w = coverageWarnings(['pan'], [m('pan')]);
    expect(w[0].text).toContain('no name or date of birth was masked');
  });
  it('an item that is shown, not masked, does not count', () => {
    const w = coverageWarnings(['pan'], [m('pan'), m('name'), { category: 'dob', masked: false }]);
    expect(w[0].missing).toEqual(['date of birth']);
  });
  it('Aadhaar back needs the address, and the QR code only when there is one on the page', () => {
    expect(coverageWarnings(['aadhaar-back'], [m('address')])).toEqual([]);
    expect(coverageWarnings(['aadhaar-back'], [m('address'), { category: 'qr', masked: false }])[0].missing).toEqual(['QR code']);
    expect(coverageWarnings(['aadhaar-back'], [])[0].missing).toEqual(['address']);
  });
  it('passport bio page: number, machine-readable lines, names and date of birth', () => {
    const ok = [m('passport'), m('passport', { field: 'mrz' }), m('name'), m('dob')];
    expect(coverageWarnings(['passport'], ok)).toEqual([]);
    expect(coverageWarnings(['passport'], [m('passport', { field: 'mrz' }), m('name'), m('dob')])[0].missing).toEqual(['passport number']);
    expect(coverageWarnings(['passport'], [m('passport'), m('name'), m('dob')])[0].missing).toEqual(['machine-readable lines']);
  });
  it('passport address page needs only the address', () => {
    expect(coverageWarnings(['passport'], [m('address')])).toEqual([]);
  });
  it('a box drawn by hand stands in for a missing field', () => {
    expect(coverageWarnings(['pan'], [m('pan'), m('name')], 1)).toEqual([]);
    expect(coverageWarnings(['pan'], [m('pan')], 1)[0].missing).toEqual(['date of birth']);
  });
  it('says nothing for a page that is not a recognised document', () => {
    expect(coverageWarnings([], [])).toEqual([]);
    expect(coverageWarnings(['voter'], [])).toEqual([]);
  });
  it('a card photographed front and back is judged as both', () => {
    const w = coverageWarnings(['aadhaar-front', 'aadhaar-back'], [m('aadhaar'), m('name'), m('dob'), m('face')]);
    expect(w.map((x) => x.docType)).toEqual(['aadhaar-back']);
  });
});
