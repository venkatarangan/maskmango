import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import type { CategoryId } from '../../../src/config';
import { verhoeffCheckDigit } from '../../../src/core/detect/validators/verhoeff';
import { layout, textOf, type LineSpec } from '../helpers';

const A = '2345678901' + verhoeffCheckDigit('2345678901').padStart(1, '0');
const AADHAAR = ('23456789012' + verhoeffCheckDigit('23456789012')).replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');
void A;

function run(lines: (string | LineSpec)[], enabled: Partial<Record<CategoryId, boolean>> = {}) {
  const words = layout(lines);
  const res = detect(words, { region: 'IN', enabled });
  const by = (c: CategoryId) => res.findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds));
  return { ...res, words, by };
}

describe('Aadhaar front', () => {
  const front = ['Government of India', 'Test Person', 'DOB: 01/01/1990', 'Male', AADHAAR, 'Aadhaar - Aam Aadmi ka Adhikar'];
  it('masks the name above the date of birth, the date and the number', () => {
    const r = run(front);
    expect(r.docTypes).toContain('aadhaar-front');
    expect(r.by('name')).toEqual(['Test Person']);
    expect(r.by('dob')).toEqual(['01/01/1990']);
    expect(r.by('aadhaar')).toEqual([AADHAAR]);
  });
  it('copes with the roomy spacing of a high-resolution photo', () => {
    const r = run(['Government of India', { text: 'Test Person', y: 299, h: 56 }, { text: 'DOB: 01/01/1990', y: 440, h: 43 }, { text: 'Male', y: 558, h: 45 }]);
    expect(r.by('name')).toEqual(['Test Person']);
  });
  it('takes two name lines (a transliteration above the English name) but never the header', () => {
    const r = run(['Government of India', 'Tesht Parson', 'Test Person', 'Year of Birth: 1990', 'Male', AADHAAR]);
    expect(r.by('name')).toEqual(['Tesht Parson Test Person']);
  });
  it('does nothing for the name when the page is not an Aadhaar card', () => {
    const r = run(['Some company', 'Test Person', 'DOB: 01/01/1990']);
    expect(r.by('name')).toEqual([]);
  });
  it('masks the unlabelled gender line only when Sex is switched on', () => {
    expect(run(front).by('sex')).toEqual([]);
    expect(run(front, { sex: true }).by('sex')).toEqual(['Male']);
  });
  it('respects the name switch', () => {
    expect(run(front, { name: false }).by('name')).toEqual([]);
  });
});

describe('Aadhaar back', () => {
  it('masks the address block starting at the S/O line even without an Address label', () => {
    const r = run(['Unique Identification Authority of India', 'S/O: Test Parent,', '12 Fake Street, Sample Nagar', 'Testville - 560001', AADHAAR, 'help@uidai.gov.in']);
    expect(r.docTypes).toContain('aadhaar-back');
    expect(r.by('address')).toEqual(['S/O: Test Parent, 12 Fake Street, Sample Nagar Testville - 560001']);
    expect(r.by('aadhaar')).toEqual([AADHAAR]);
  });
  it('also works with the Address label', () => {
    const r = run(['Unique Identification Authority of India', 'Address:', 'C/O Test Parent, 12 Fake Street', 'Testville - 560001', AADHAAR]);
    expect(r.by('address')).toHaveLength(1);
    expect(r.by('address')[0]).toContain('560001');
  });
});

describe('PAN card', () => {
  it('old layout: the first two text lines under the header are the name and the father\'s name', () => {
    const r = run(['INCOME TAX DEPARTMENT   GOVT. OF INDIA', 'TEST PERSON', 'TEST PARENT', 'Date of Birth', '01/01/1990', 'Permanent Account Number', 'ABCPE1234F', 'Signature']);
    expect(r.docTypes).toContain('pan');
    expect(r.by('name')).toEqual(['TEST PERSON', 'TEST PARENT']);
    expect(r.by('pan')).toEqual(['ABCPE1234F']);
    expect(r.by('dob')).toEqual(['01/01/1990']);
  });
  it('new layout: labels give the names and the template adds nothing more', () => {
    const r = run(['INCOME TAX DEPARTMENT   GOVT. OF INDIA', 'Permanent Account Number Card', 'ABCPE1234F', 'Name', 'TEST PERSON', "Father's Name", 'TEST PARENT', 'Date of Birth', '01/01/1990']);
    expect(r.by('name')).toEqual(['TEST PERSON', 'TEST PARENT']);
  });
});

describe('Indian passport data page', () => {
  const page = [
    'Republic of India',
    'Type P   Country Code IND   Passport No. K1234567',
    'Surname / Nom',
    'PERSON',
    'Given Name(s)',
    'TEST QUINN',
    'Nationality INDIAN',
    'Date of Birth 01/01/1990',
    'Place of Birth TESTVILLE',
    'Date of Expiry 01/01/2030',
  ];
  it('masks names, number and date of birth; optional fields stay off', () => {
    const r = run(page);
    expect(r.docTypes).toContain('passport');
    expect(r.by('name')).toEqual(['PERSON', 'TEST QUINN']);
    expect(r.by('passport')).toEqual(['K1234567']);
    expect(r.by('dob')).toEqual(['01/01/1990']);
    expect(r.by('nationality')).toEqual([]);
    expect(r.by('placeOfBirth')).toEqual([]);
  });
  it('masks place of birth and expiry when those categories are on', () => {
    const r = run(page, { placeOfBirth: true, issueExpiryDates: true });
    expect(r.by('placeOfBirth')).toEqual(['TESTVILLE']);
    expect(r.by('issueExpiryDates')).toEqual(['01/01/2030']);
  });
  it('masks the parents and spouse names', () => {
    const r = run([...page, 'Name of Father / Legal Guardian', 'TEST PARENT', 'Name of Mother', 'TEST MOTHER']);
    expect(r.by('name')).toEqual(expect.arrayContaining(['TEST PARENT', 'TEST MOTHER']));
  });
});

describe('Voter ID', () => {
  it('masks the elector name, relation name, number and date of birth', () => {
    const r = run(['ELECTION COMMISSION OF INDIA', 'IDENTITY CARD', 'ABC1234567', "Elector's Name : Test Person", "Father's Name : Test Parent", 'Sex : Male', 'Date of Birth : 01/01/1990']);
    expect(r.docTypes).toContain('voter');
    expect(r.by('name')).toEqual(['Test Person', 'Test Parent']);
    expect(r.by('voterId')).toEqual(['ABC1234567']);
    expect(r.by('dob')).toEqual(['01/01/1990']);
  });
});
