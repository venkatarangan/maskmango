// Regression tests for pages that are NOT ID documents but looked like one (v0.5.2): surveys, claim sheets, clinic
// forms, order and delivery pages, payslips, and a passport whose names look like its header words. Everything here is
// made up. "No misfire" means the page is not typed as an ID, so nothing on it is masked by a card template (titles as
// names, every date as a birth date, every 12-digit number as an Aadhaar), while real personal data on it still is.
import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import type { CategoryId } from '../../../src/config';
import { verhoeffValid, verhoeffCheckDigit } from '../../../src/core/detect/validators/verhoeff';
import { mrzCheckDigit } from '../../../src/core/detect/validators/mrz-check';
import { layout, textOf, type LineSpec } from '../helpers';

function run(lines: (string | LineSpec)[], enabled: Partial<Record<CategoryId, boolean>> = {}) {
  const words = layout(lines);
  const res = detect(words, { region: 'IN', enabled });
  const by = (c: CategoryId) => res.findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds));
  return { ...res, words, by };
}

/** A 12-digit reference number whose Verhoeff check digit is WRONG (the usual case for any order or tracking number). */
function badRef(seed: string): string {
  const body = seed.slice(0, 11);
  const right = verhoeffCheckDigit(body);
  const digits = body + String((Number(right) + 3) % 10);
  expect(verhoeffValid(digits)).toBe(false);
  return digits;
}
const grouped = (d: string) => d.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');
const REF = badRef('48291537601');
const REF2 = badRef('73920184562');

const personalCategories: CategoryId[] = ['aadhaar', 'dob', 'name', 'address'];
const noCardMasks = (r: ReturnType<typeof run>) => {
  expect(r.docTypes).toEqual([]);
  for (const c of personalCategories) expect(r.by(c), c).toEqual([]);
};

describe('pages that are not an ID card', () => {
  it('a survey with "Gender: Male", a date and an order reference', () => {
    noCardMasks(run(['Customer Satisfaction Survey', 'Gender: Male', 'Survey date: 12/03/2024', `Order ref ${REF}`, 'How would you rate our service?']));
    noCardMasks(run(['Customer Satisfaction Survey', 'Gender: Female', 'Survey date: 12/03/2024', `Order ref ${grouped(REF)}`]));
  });
  it('a claim sheet with "DOS:" (date of service)', () => {
    noCardMasks(run(['Medical Claim Sheet', 'DOS: 12/03/2024', 'Sex: M', `Claim no ${grouped(REF2)}`, 'Provider: Test Clinic']));
    // even with a number that passes the check digit: DOS is not a birth label
    const valid = grouped('23456789012' + verhoeffCheckDigit('23456789012'));
    const r = run(['Medical Claim Sheet', 'DOS: 12/03/2024', 'Sex: M', `Claim no ${valid}`, 'Provider: Test Clinic']);
    expect(r.docTypes).toEqual([]);
    expect(r.by('dob')).toEqual([]);
    expect(r.by('name')).toEqual([]);
  });
  it('a clinic form: the date of birth the patient writes is masked, the form title and the visit are not', () => {
    const r = run(['Sunrise Family Clinic', 'Patient Registration Form', 'Date of Birth: 01/01/1990', 'Gender: Male', 'Visit on 14/05/2024', `Appointment ${grouped(REF)}`]);
    expect(r.docTypes).toEqual([]);
    expect(r.by('dob')).toEqual(['01/01/1990']);
    expect(r.by('name')).toEqual([]);
    expect(r.by('aadhaar')).toEqual([]);
  });
  it('an order page with 12-digit references and dates', () => {
    const r = run(['Order Confirmation', 'Placed on 02/02/2024', 'Gender: Unisex fit', `Order number ${REF}`, `Tracking ${REF2}`, 'Delivery 05/02/2024', 'Thank you for shopping']);
    noCardMasks(r);
  });
  it('a delivery label with C/O, a PIN code and a 12-digit tracking number is not the back of an Aadhaar', () => {
    const r = run(['Deliver to', 'C/O Test Receiver', '12 Fake Street, Sample Nagar', 'Testville - 560001', `Tracking no ${REF}`, 'Handle with care']);
    expect(r.docTypes).toEqual([]);
    expect(r.by('aadhaar')).toEqual([]);
    // the grouped form of the same number, too
    const g = run(['Deliver to', 'C/O Test Receiver', '12 Fake Street, Sample Nagar', 'Testville - 560001', `Tracking no ${grouped(REF)}`]);
    expect(g.docTypes).toEqual([]);
    expect(g.by('aadhaar')).toEqual([]);
  });
});

describe('a payslip is not a PAN card', () => {
  const payslip = [
    'Acme Test Industries Pvt Ltd',
    'Payslip for March 2024',
    'Employee code E1042',
    'Employee PAN: ABCPE1234F',
    'Department: Finance',
    'Designation: Analyst',
    'Bank: Test Bank',
    'Basic pay 40,000',
    'HRA 16,000',
    'Special allowance 9,000',
    'Gross earnings 65,000',
    'Provident fund 4,800',
    'Professional tax 200',
    'Income Tax deducted at source 5,200',
    'Total deductions 10,200',
    'Net pay 54,800',
    'Pay date',
    '31/03/2024',
    'Leave balance 12',
    'Generated on',
    '01/04/2024',
    'This is a computer generated payslip',
    'Please contact HR for queries',
    'Registered office: 1 Test Road',
    'Testville',
    'Income Tax Act section 192 applies',
    'Declaration status: submitted',
    'Page 1 of 1',
    'Confidential',
  ];
  it('the Income Tax words and a PAN-shaped number do not make it one, and its date-only lines are not dates of birth', () => {
    const r = run(payslip, { pan: true });
    expect(r.docTypes).not.toContain('pan');
    expect(r.by('dob')).toEqual([]);
    expect(r.by('name')).toEqual([]);
    // the PAN printed next to its "PAN" label is still personal and is masked
    expect(r.by('pan')).toEqual(['ABCPE1234F']);
  });
  it('even when it prints the words "Permanent Account Number"', () => {
    const r = run(payslip.map((l) => (l.startsWith('Employee PAN') ? 'Permanent Account Number: ABCPE1234F' : l)));
    expect(r.docTypes).not.toContain('pan');
    expect(r.by('dob')).toEqual([]);
  });
  it('a real PAN card is still one: header pair, or the Permanent Account Number label on a short page', () => {
    expect(run(['INCOME TAX DEPARTMENT   GOVT. OF INDIA', 'TEST PERSON', 'TEST PARENT', '01/01/1990', 'ABCPE1234F']).docTypes).toContain('pan');
    expect(run(['Permanent Account Number', 'ABCPE1234F', 'Name', 'TEST PERSON', '01/01/1990']).docTypes).toContain('pan');
  });
});

describe('Aadhaar pages are still recognised', () => {
  const valid = grouped('23456789012' + verhoeffCheckDigit('23456789012'));
  it('by an Aadhaar word, a date, a gender and a number', () => {
    expect(run(['Aadhaar', 'Test Person', 'DOB: 01/01/1990', 'Male', valid]).docTypes).toContain('aadhaar-front');
  });
  it('by structure alone only with a number that passes the check digit', () => {
    expect(run(['Test Person', 'DOB: 01/01/1990', 'Male', valid]).docTypes).toContain('aadhaar-front');
    expect(run(['Test Person', 'DOB: 01/01/1990', 'Male', grouped(REF)]).docTypes).toEqual([]);
  });
  it('a specimen card with placeholder zeros counts', () => {
    expect(run(['Test Person', 'DOB: 01/01/1990', 'Male', '0000 0000 0000']).docTypes).toContain('aadhaar-front');
  });
});

describe('MRZ echo does not turn header words into names', () => {
  const d = (f: string) => String(mrzCheckDigit(f));
  const docNo = 'K9876543<';
  const dob = '850214';
  const exp = '300101';
  const personal = '<'.repeat(14);
  const l1 = 'P<INDBARTH<<INDIRA'.padEnd(44, '<');
  let l2 = `${docNo}${d(docNo)}IND${dob}${d(dob)}F${exp}${d(exp)}${personal}${d(personal)}`;
  l2 += d(l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43));
  const page = [
    'REPUBLIC OF INDIA',
    'Passport',
    'Type  Country Code  Passport No.',
    'P     IND           K9876543',
    'Surname',
    'BARTH',
    'Given Name(s)',
    'INDIRA',
    'Nationality',
    'INDIAN',
    'Date of Birth',
    '14/02/1985',
    'Place of Birth',
    'TESTVILLE, INDIA',
    'Date of Issue',
    '02/01/2020',
    'Date of Expiry',
    '01/01/2030',
    'Issuing Authority',
    'REGIONAL PASSPORT OFFICE',
    l1,
    l2,
  ];
  it('the synthetic MRZ is valid (so the test is about the echo)', () => {
    expect(l1).toHaveLength(44);
    expect(l2).toHaveLength(44);
  });
  it('masks the names INDIRA and BARTH where they are printed, and nothing that only looks like them', () => {
    const r = run(page, { name: true, dob: true, passport: true });
    const names = r.by('name');
    expect(names).toEqual(expect.arrayContaining(['BARTH', 'INDIRA']));
    for (const n of names) {
      expect(n).not.toMatch(/INDIA\b/);
      expect(n).not.toMatch(/REPUBLIC/);
      expect(n).not.toMatch(/birth/i);
    }
    // INDIA in the header and in "Place of Birth ... INDIA", the Birth labels: untouched
    const maskedWords = new Set(r.findings.flatMap((f) => f.wordIds ?? []));
    const untouched = (text: string) => r.words.filter((w) => w.text === text).every((w) => !maskedWords.has(w.id));
    expect(untouched('INDIA')).toBe(true);
    expect(untouched('REPUBLIC')).toBe(true);
    expect(untouched('Birth')).toBe(true);
    expect(untouched('INDIA,')).toBe(true);
  });
  it('a short name must match exactly and a longer one may be one edit off, starting with the same letter', () => {
    const lines = (surname: string, word: string) => {
      const mrz1 = `P<IND${surname}<<ANNA`.padEnd(44, '<');
      return run(['Passport', `Counter signed ${word} at the office`, mrz1, l2], { name: true, passport: true, dob: false });
    };
    expect(lines('ROSS', 'ROSE').by('name')).not.toContain('ROSE'); // 4 letters: no edits
    expect(lines('ROSS', 'ROSS').by('name')).toContain('ROSS');
    expect(lines('ERIKSSON', 'ER1KSSON').by('name')).toContain('ER1KSSON'); // look-alike swap, long name
    expect(lines('ERIKSSON', 'XRIKSSON').by('name')).not.toContain('XRIKSSON'); // different first letter
  });
});

describe('dates are not phone numbers', () => {
  it('issue and expiry dates side by side, in any common writing, are not masked as a phone number', () => {
    for (const line of ['15/03/2018 14/03/2028', '15 03 2018   14 03 2028', '15-03-2018 14-03-2028', '15 Mar 2018 14 Mar 2028', '15032018 14032028', 'Date of Issue 15/03/2018 Date of Expiry 14/03/2028']) {
      const r = run(['Republic of India', 'Passport', line], { phone: true, issueExpiryDates: false });
      expect(r.by('phone'), line).toEqual([]);
    }
  });
  it('and a real phone number next to a date still is one', () => {
    const r = run(['Issued 15/03/2018 call +91 98765 43210'], { phone: true });
    expect(r.by('phone')).toEqual(['+91 98765 43210']);
  });
  it('the issue and expiry dates of a passport are masked only when that category is on', () => {
    const page = ['Republic of India', 'Passport', 'Surname', 'TESTER', 'Date of Issue', '15/03/2018', 'Date of Expiry', '14/03/2028'];
    expect(run(page, { issueExpiryDates: false }).findings.filter((f) => f.category === 'issueExpiryDates')).toEqual([]);
    expect(run(page, {}).by('dob')).toEqual([]);
    expect(run(page, { issueExpiryDates: true }).by('issueExpiryDates').length).toBeGreaterThan(0);
  });
});

describe('an Aadhaar front whose printing OCR garbled', () => {
  it('is still recognised by its Virtual ID line, however VID was read, with a valid number, a date and a gender', () => {
    const body = '482915376018'.slice(0, 11);
    const number = body + verhoeffCheckDigit(body);
    const grouped = `${number.slice(0, 4)} ${number.slice(4, 8)} ${number.slice(8)}`;
    const r = run(['Comarrmert of', 'Test Person', 'mt 07/11/1965', 'FEMALE', grouped, `VIO ${grouped} 0585`]);
    expect(r.docTypes).toContain('aadhaar-front');
  });
  it('but a tracking line that merely starts with three letters and digits is not a Virtual ID', () => {
    const r = run(['Order summary', 'Gender: Male', 'Date 12/03/2024', 'VIP 1234 5678 9012']);
    expect(r.docTypes).toEqual([]);
  });
});

describe('a birth label OCR could not read', () => {
  const body = '582915376014'.slice(0, 11);
  const number = body + verhoeffCheckDigit(body);
  const grouped = `${number.slice(0, 4)} ${number.slice(4, 8)} ${number.slice(8)}`;
  it('is taken from the garbled word before the date, next to a valid number and a gender word', () => {
    expect(run(['Test Person', 'TOR 07/11/1965', 'MALE', grouped]).docTypes).toContain('aadhaar-front');
  });
  it('but not for a claim sheet, whose "DOS" is a date of service, or for a number that is no Aadhaar', () => {
    expect(run(['Claim', 'DOS 07/11/2023', 'MALE', grouped]).docTypes).toEqual([]);
    expect(run(['Test Person', 'TOR 07/11/1965', 'MALE', '4829 1537 6019']).docTypes).toEqual([]);
  });
});
