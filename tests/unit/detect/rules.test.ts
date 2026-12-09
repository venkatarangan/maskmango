import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import type { CategoryId } from '../../../src/config';
import { verhoeffCheckDigit } from '../../../src/core/detect/validators/verhoeff';
import { luhnCheckDigit } from '../../../src/core/detect/validators/luhn';
import { gstinCheckChar } from '../../../src/core/detect/validators/gstin';
import { layout, textOf, type LineSpec } from '../helpers';

const aadhaar = (body11: string) => body11 + verhoeffCheckDigit(body11);
const AADHAAR = aadhaar('23456789012');
const AADHAAR_SPACED = `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`;

function run(lines: (string | LineSpec)[], enabled: Partial<Record<CategoryId, boolean>> = {}) {
  const words = layout(lines);
  const { findings } = detect(words, { region: 'IN', enabled });
  const by = (c: CategoryId) => findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds));
  return { words, findings, by };
}

describe('Aadhaar and VID', () => {
  it('finds a 12-digit number with a valid Verhoeff check, in one word or split into groups', () => {
    expect(run([`Your number ${AADHAAR}`]).by('aadhaar')).toEqual([AADHAAR]);
    expect(run([AADHAAR_SPACED]).by('aadhaar')).toEqual([AADHAAR_SPACED]);
    expect(run([AADHAAR.replace(/(\d{4})(\d{4})(\d{4})/, '$1-$2-$3')]).by('aadhaar')).toHaveLength(1);
  });
  it('finds it when OCR reads digits as look-alike letters (O, l, S, B)', () => {
    const noisy = AADHAAR_SPACED.replace('0', 'O').replace('1', 'l');
    expect(noisy).not.toBe(AADHAAR_SPACED);
    expect(run([noisy]).by('aadhaar')).toEqual([noisy]);
  });
  it('rejects a number that fails the checksum, starts with 0 or 1, or has the wrong length', () => {
    const bad = AADHAAR.slice(0, 11) + String((Number(AADHAAR[11]) + 1) % 10);
    expect(run([`Ref ${bad}`]).by('aadhaar')).toEqual([]);
    expect(run([`${aadhaar('12345678901')}`]).by('aadhaar')).toEqual([]);
    expect(run([`${aadhaar('2345678901')}`]).by('aadhaar')).toEqual([]);
  });
  it('accepts a checksum slip when an Aadhaar label is next to the number', () => {
    const bad = AADHAAR.slice(0, 11) + String((Number(AADHAAR[11]) + 1) % 10);
    expect(run([`Aadhaar No: ${bad}`]).by('aadhaar')).toEqual([bad]);
  });
  it('finds a 16-digit VID and the masked form', () => {
    const vid = '9' + '123456789012345'.slice(0, 14);
    const full = vid + verhoeffCheckDigit(vid);
    expect(full).toHaveLength(16);
    expect(run([`VID: ${full.slice(0, 4)} ${full.slice(4, 8)} ${full.slice(8, 12)} ${full.slice(12)}`]).by('aadhaar')).toHaveLength(1);
    expect(run(['XXXX XXXX 3456']).by('aadhaar')).toEqual(['XXXX XXXX 3456']);
    expect(run(['xxxx-xxxx-3456']).by('aadhaar')).toHaveLength(1);
  });
});

describe('PAN', () => {
  it('matches the structure with a valid holder type', () => {
    expect(run(['PAN ABCPE1234F']).by('pan')).toEqual(['ABCPE1234F']);
  });
  it('rejects a wrong holder letter, lowercase and longer tokens', () => {
    expect(run(['ABCXE1234F']).by('pan')).toEqual([]);
    expect(run(['abcpe1234f']).by('pan')).toEqual([]);
    expect(run(['ABCPE1234FG']).by('pan')).toEqual([]);
  });
  it('repairs OCR look-alikes by position', () => {
    expect(run(['ABCPEOZ5IF']).by('pan')).toEqual([]); // repairable, but only one real digit: not enough evidence
    expect(run(['ABCPE1Z34F']).by('pan')).toEqual(['ABCPE1Z34F']); // two or more real digits plus a repairable one are
    expect(run(['ABCPE123SF']).by('pan')).toEqual(['ABCPE123SF']);
    expect(run(['A8CPE1234F']).by('pan')).toEqual(['A8CPE1234F']);
  });
});

describe('Passport', () => {
  it('finds the Indian format with or without a label', () => {
    expect(run(['K1234567']).by('passport')).toEqual(['K1234567']);
    expect(run(['Passport No. K1234567']).by('passport')).toEqual(['K1234567']);
    expect(run(['Q1234567']).by('passport')).toEqual([]); // Q is never used
    expect(run(['K0234567']).by('passport')).toEqual([]);
  });
  it('needs a label for a US 9-digit or a generic passport number', () => {
    expect(run(['Passport Number: 123456789']).by('passport')).toEqual(['123456789']);
    expect(run(['Passport No: 123 456 789']).by('passport')).toEqual(['123 456 789']);
    expect(run(['Ref 123456789']).by('passport')).toEqual([]);
    expect(run(['Passport No: XY123456']).by('passport')).toEqual(['XY123456']);
  });
  it('masks both MRZ lines in full, with check digits validated', () => {
    const l1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
    const l2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';
    const r = run(['Passport', l1, l2]);
    const f = r.findings.filter((x) => x.category === 'passport');
    expect(f).toHaveLength(1);
    expect(f[0].wordIds).toHaveLength(2);
    expect(f[0].confidence).toBeGreaterThan(0.95);
  });
  it('still masks an MRZ whose second line has OCR errors, at lower confidence', () => {
    const l1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
    const l2 = 'L898902C36UTO7408I22F12O4159ZE184226B<<<<<I0'.replace('I', '1');
    const f = run([l1, l2]).findings.filter((x) => x.category === 'passport');
    expect(f).toHaveLength(1);
  });
  it('masks an MRZ whose "<" fillers were read as K and L (typical OCR output)', () => {
    const f = run(['P<INDPERSON<<TEST<QUINN<<<<<<KKKLKLKLKLLLKLKLKLKLKLKLKK', 'M5839204<9IND9001011F3012316<<<<<00']).findings.filter((x) => x.category === 'passport');
    expect(f).toHaveLength(1);
    expect(f[0].wordIds).toHaveLength(2);
  });
  it('handles a three-line ID card MRZ', () => {
    const f = run(['I<UTOD231458907<<<<<<<<<<<<<<<', '7408122F1204159UTO<<<<<<<<<<<6', 'ERIKSSON<<ANNA<MARIA<<<<<<<<<<'], {}).findings.filter((x) => x.category === 'passport');
    expect(f).toHaveLength(1);
    expect(f[0].wordIds).toHaveLength(3);
  });
  it('does not take an ordinary uppercase line for an MRZ', () => {
    expect(run(['THIS IS A NORMAL HEADING IN CAPITALS']).by('passport')).toEqual([]);
  });
});

describe('US SSN', () => {
  it('finds dashed SSNs and rejects never-issued ranges', () => {
    expect(run(['SSN 512-48-7391']).by('ssn')).toEqual(['512-48-7391']);
    expect(run(['512-48-7391']).by('ssn')).toEqual(['512-48-7391']);
    for (const bad of ['000-12-3456', '666-12-3456', '900-12-3456', '987-65-4321', '123-00-4567', '123-45-0000']) expect(run([bad]).by('ssn')).toEqual([]);
  });
  it('needs a label for the undashed form', () => {
    expect(run(['SSN: 512487391']).by('ssn')).toEqual(['512487391']);
    expect(run(['Social Security Number 512 48 7391']).by('ssn')).toEqual(['512 48 7391']);
    expect(run(['Order 512487391']).by('ssn')).toEqual([]);
  });
});

describe('Voter ID, driving licence, GSTIN, IFSC', () => {
  it('EPIC: three letters and seven digits', () => {
    expect(run(['EPIC No: ABC1234567']).by('voterId')).toEqual(['ABC1234567']);
    expect(run(['ABC123456']).by('voterId')).toEqual([]);
  });
  it('driving licence: state, RTO, year, serial', () => {
    expect(run(['DL No KA01 20110012345']).by('drivingLicence')).toEqual(['KA01 20110012345']);
    expect(run(['KA0120110012345']).by('drivingLicence')).toHaveLength(1);
    expect(run(['KA01 12345']).by('drivingLicence')).toEqual([]);
    expect(run(['Driving Licence No: MH12 345678901']).by('drivingLicence')).toHaveLength(1);
  });
  it('GSTIN: structure and checksum', () => {
    expect(run(['GSTIN 27AAPFU0939F1ZV']).by('gstin')).toEqual(['27AAPFU0939F1ZV']);
    const body = '29ABCDE1234F1Z';
    const ok = body + gstinCheckChar(body);
    expect(run([ok]).by('gstin')).toEqual([ok]);
    expect(run(['99ABCDE1234F1Z5']).by('gstin')).toEqual([]);
  });
  it('IFSC: four letters, zero, six characters', () => {
    expect(run(['IFSC: SBIN0001234']).by('ifsc')).toEqual(['SBIN0001234']);
    expect(run(['SBIN1001234']).by('ifsc')).toEqual([]);
  });
});

describe('Cards and bank accounts', () => {
  const visa = '411111111111' + '1111';
  it('finds Luhn-valid card numbers with a known prefix, plain or in groups', () => {
    expect(run([`Card ${visa}`]).by('card')).toEqual([visa]);
    expect(run(['4111 1111 1111 1111']).by('card')).toEqual(['4111 1111 1111 1111']);
    expect(run(['3782 822463 10005']).by('card')).toHaveLength(1);
  });
  it('rejects numbers failing Luhn, or Luhn-valid ones with no card prefix or label', () => {
    expect(run(['4111 1111 1111 1112']).by('card')).toEqual([]);
    const body = '9000000000000';
    const odd = body + luhnCheckDigit(body);
    expect(run([odd]).by('card')).toEqual([]);
    expect(run([`Card No: ${odd}`]).by('card')).toEqual([odd]);
  });
  it('bank account numbers only with a label', () => {
    expect(run(['A/c No: 123456789012']).by('bankAccount')).toEqual(['123456789012']);
    expect(run(['Account Number 12345678901']).by('bankAccount')).toEqual(['12345678901']);
    expect(run(['Reference 12345678901']).by('bankAccount')).toEqual([]);
  });
  it('a label above the number counts too', () => {
    expect(run(['Account No', '123456789012']).by('bankAccount')).toEqual(['123456789012']);
  });
});

describe('Phone and email', () => {
  it('finds Indian mobile numbers in several shapes', () => {
    expect(run(['Mobile: 9876543210']).by('phone')).toEqual(['9876543210']);
    expect(run(['Call 98765 43210 today']).by('phone')).toEqual(['98765 43210']);
    expect(run(['+91 98765 43210']).by('phone')).toEqual(['+91 98765 43210']);
    expect(run(['+91-9876543210']).by('phone')).toHaveLength(1);
  });
  it('finds international numbers through libphonenumber', () => {
    expect(run(['+44 20 7946 0958']).by('phone')).toHaveLength(1);
    const us = run(['Tel (415) 555-2671'], {}).by('phone');
    expect(us.length + run(['+1 650-253-0000']).by('phone').length).toBeGreaterThan(0);
  });
  it('ignores numbers that are not phones', () => {
    expect(run(['Total 12,345.00 paid']).by('phone')).toEqual([]);
    expect(run(['PIN 560001']).by('phone')).toEqual([]);
    expect(run(['Date 01/02/2023']).by('phone')).toEqual([]);
  });
  it('finds emails, also when OCR spaces out the @', () => {
    expect(run(['Mail test.person@example.com now']).by('email')).toEqual(['test.person@example.com']);
    expect(run(['test.person @example.com']).by('email')).toEqual(['test.person @example.com']);
    expect(run(['not an email @ all']).by('email')).toEqual([]);
  });
});

describe('Date of birth', () => {
  it('finds dates next to a birth label', () => {
    expect(run(['DOB: 01/02/1990']).by('dob')).toEqual(['01/02/1990']);
    expect(run(['Date of Birth 1 Feb 1990']).by('dob')).toEqual(['1 Feb 1990']);
    expect(run(['Born on February 1, 1990']).by('dob')).toHaveLength(1);
    expect(run(['जन्म तिथि / DOB: 1990-02-01']).by('dob')).toEqual(['1990-02-01']);
    expect(run(['Year of Birth: 1990']).by('dob')).toEqual(['1990']);
  });
  it('finds a date under its label', () => {
    expect(run(['Date of Birth', '01/02/1990']).by('dob')).toEqual(['01/02/1990']);
  });
  it('ignores dates without a birth label, and issue dates after a DOB label', () => {
    expect(run(['Invoice date 01/02/2023']).by('dob')).toEqual([]);
    expect(run(['01/02/1990']).by('dob')).toEqual([]);
    expect(run(['DOB: 01/02/1990   Date of Issue: 05/06/2015']).by('dob')).toEqual(['01/02/1990']);
  });
});

describe('overlapping categories', () => {
  it('prefers the validated Aadhaar over the phone pattern for the same digits', () => {
    const a = aadhaar('91234567890');
    const r = run([a]);
    expect(r.by('aadhaar')).toEqual([a]);
    expect(r.by('phone')).toEqual([]);
  });
  it('a labelled account number is not also reported as a phone number', () => {
    const r = run(['Account No: 9876543210']);
    expect(r.by('bankAccount')).toEqual(['9876543210']);
    expect(r.by('phone')).toEqual([]);
  });
});

describe('category switches', () => {
  it('skips a category the visitor turned off', () => {
    expect(run([`PAN ABCPE1234F ${AADHAAR}`], { pan: false }).findings.map((f) => f.category)).toEqual(['aadhaar']);
  });
});
