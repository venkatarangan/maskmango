// Regression tests for the findings of the Phase 1 review (one test per concrete failing input).
import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import type { CategoryId } from '../../../src/config';
import { knownCardPrefix } from '../../../src/core/detect/rules/card';
import { luhnCheckDigit } from '../../../src/core/detect/validators/luhn';
import { verhoeffCheckDigit } from '../../../src/core/detect/validators/verhoeff';
import { layout, textOf, type LineSpec } from '../helpers';

const aadhaar = (body11: string) => body11 + verhoeffCheckDigit(body11);
const AADHAAR = aadhaar('23456789012');
const GROUPS = `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`;

function run(lines: (string | LineSpec)[], enabled: Partial<Record<CategoryId, boolean>> = {}) {
  const words = layout(lines);
  const { findings } = detect(words, { region: 'IN', enabled });
  const by = (c: CategoryId) => findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds));
  return { words, findings, by };
}

describe('review 1: names that start with initials or short words', () => {
  it('detects "Name: A Ramesh Kumar", "Name: A. K. Sharma" and "Name: On Kumar"', () => {
    expect(run(['Name: A Ramesh Kumar']).by('name')).toEqual(['A Ramesh Kumar']);
    expect(run(['Name: A. K. Sharma']).by('name')).toEqual(['A. K. Sharma']);
    expect(run(['Name: On Kumar']).by('name')).toEqual(['On Kumar']);
  });
  it('still rejects a sentence after the label and a blank field', () => {
    expect(run(['Name: the company is closed']).by('name')).toEqual([]);
    expect(run(['Name: per the above']).by('name')).toEqual([]);
    expect(run(['Name: No']).by('name')).toEqual([]);
    expect(run(['Name: A']).by('name')).toEqual([]);
  });
});

describe('review 2: an address does not end on a number in the middle of a line', () => {
  it('masks all three lines of "Flat 10001, MG Road / Bengaluru / Karnataka 560001"', () => {
    expect(run(['Address: Flat 10001, MG Road', 'Bengaluru', 'Karnataka 560001']).by('address')).toEqual(['Flat 10001, MG Road Bengaluru Karnataka 560001']);
  });
  it('masks all lines when the first value starts with a 6-digit number', () => {
    expect(run(['Address: 123456 Main Street', 'Springfield', 'Anystate 560001']).by('address')).toEqual(['123456 Main Street Springfield Anystate 560001']);
  });
  it('still ends on a PIN, a spaced PIN, a ZIP+4, or a PIN followed by the country', () => {
    expect(run(['Address: 12 Fake Street, Town 560001', 'Name: Test Person']).by('address')).toEqual(['12 Fake Street, Town 560001']);
    expect(run(['Address: 12 Fake Street', 'Town 560 001', 'Phone: 98765 43210']).by('address')).toEqual(['12 Fake Street Town 560 001']);
    expect(run(['Address: 1 Test Way', 'Springfield, ST 94105-1234', 'Notes follow here']).by('address')).toEqual(['1 Test Way Springfield, ST 94105-1234']);
    expect(run(['Address: 12 Fake Street', 'Town 560001, India', 'Notes follow here']).by('address')).toEqual(['12 Fake Street Town 560001, India']);
  });
  it('keeps the six-line cap', () => {
    const r = run(['Address: l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8']);
    expect(r.by('address')).toEqual(['l1 l2 l3 l4 l5 l6']);
  });
});

describe('review 3: short numbers stuck to a number', () => {
  it('finds an Aadhaar after a leading serial number', () => {
    expect(run([`1 ${GROUPS}`]).by('aadhaar')).toEqual([GROUPS]);
    expect(run([`2. ${GROUPS}`]).by('aadhaar')).toEqual([GROUPS]);
    expect(run([`Ref 2024 ${GROUPS}`]).by('aadhaar')).toEqual([GROUPS]);
  });
  it('finds an Aadhaar followed by a short number', () => {
    expect(run([`${GROUPS} 5`]).by('aadhaar')).toEqual([GROUPS]);
  });
  it('finds a card followed by a CVV or by an expiry', () => {
    const body = '411111111111111';
    const visa = body + luhnCheckDigit(body);
    const grouped = visa.replace(/(\d{4})(?=\d)/g, '$1 ');
    expect(run([`${grouped} 123`]).by('card')).toEqual([grouped]);
    expect(run([`${grouped} 12 27`]).by('card')).toEqual([grouped]);
  });
  it('does not mask the stray numbers themselves', () => {
    const r = run([`2024 ${GROUPS}`]);
    expect(r.findings.flatMap((f) => f.wordIds ?? [])).toHaveLength(3);
  });
});

describe('review 4: dates of birth with spaces or two-digit years', () => {
  it('masks the whole date in "DOB: 12 / 05 / 1990" and "DOB: 12 05 1990"', () => {
    expect(run(['DOB: 12 / 05 / 1990']).by('dob')).toEqual(['12 / 05 / 1990']);
    expect(run(['DOB: 12 05 1990']).by('dob')).toEqual(['12 05 1990']);
  });
  it('detects two-digit years right after a DOB label', () => {
    expect(run(['DOB: 12/05/90']).by('dob')).toEqual(['12/05/90']);
    expect(run(['DOB 12 May 90']).by('dob')).toEqual(['12 May 90']);
  });
  it('does not treat a two-digit-year date without a DOB label as a date of birth', () => {
    expect(run(['Invoice 12/05/90']).by('dob')).toEqual([]);
    expect(run(['12 May 90']).by('dob')).toEqual([]);
  });
});

describe('review 5: account labels without "No"', () => {
  it('detects "Account: 123456789012" and "Savings Account 123456789012"', () => {
    expect(run(['Account: 123456789012']).by('bankAccount')).toEqual(['123456789012']);
    expect(run(['Savings Account 123456789012']).by('bankAccount')).toEqual(['123456789012']);
    expect(run(['Acct: 123456789012']).by('bankAccount')).toEqual(['123456789012']);
  });
  it('does not take any long number for an account number', () => {
    expect(run(['Account holder is verified', 'Reference 123456789012']).by('bankAccount')).toEqual([]);
  });
});

describe('review 9: merge keeps a weaker finding that is not fully contained', () => {
  it('drops a contained loser but keeps one that covers extra words', async () => {
    const { mergeFindings } = await import('../../../src/core/detect');
    const f = (category: CategoryId, wordIds: number[], confidence: number) => ({ category, wordIds, confidence, source: 'rule' as const });
    expect(mergeFindings([f('aadhaar', [1, 2, 3], 0.95), f('phone', [2, 3], 0.65)]).map((x) => x.category)).toEqual(['aadhaar']);
    const kept = mergeFindings([f('aadhaar', [1, 2, 3], 0.95), f('phone', [2, 3, 4], 0.65)]);
    expect(kept.map((x) => x.category).sort()).toEqual(['aadhaar', 'phone']);
    expect(new Set(kept.flatMap((x) => x.wordIds ?? []))).toEqual(new Set([1, 2, 3, 4]));
  });
});

describe('review 10: MRZ lines with OCR garbage in place of "<"', () => {
  const line2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';
  it('masks a pair whose fillers were read as ( « c K L', () => {
    const l1 = 'P(UTOERIKSSON((ANNA(MARIA((((c(((((((((((((((';
    const l2 = 'L898902C36UTO7408122F1204159ZE184226B«««««10';
    const f = run([l1, l2]).findings.filter((x) => x.category === 'passport');
    expect(f).toHaveLength(1);
    expect(f[0].wordIds).toHaveLength(2);
  });
  it('masks a garbled first line next to a normal second line', () => {
    const f = run(['P<UTOERIKSSON<<ANNA<MARIA(((((cKKKKLLL(((', line2]).findings.filter((x) => x.category === 'passport');
    expect(f).toHaveLength(1);
    expect(f[0].wordIds).toHaveLength(2);
  });
  it('masks a lone garbled "P" line when passport words are just above it', () => {
    const l1 = 'P(UTOERIKSSON((ANNA(MARIA((((c(((((((((((((((';
    expect(run(['Passport', l1]).findings.filter((x) => x.category === 'passport')).toHaveLength(1);
    // A first line with the "P<" start and country code is an MRZ line by itself, whatever is around it.
    expect(run(['Shopping list', l1]).findings.filter((x) => x.category === 'passport')).toHaveLength(1);
    // Without that start (a P and a word), a garbled line needs the passport words.
    const l2 = 'PXUTOERIKSSONKKKANNAKMARIAKKKKcKKKKKKKKKKKKKKK';
    expect(run(['Shopping list', l2]).findings.filter((x) => x.category === 'passport')).toHaveLength(0);
  });
  it('does not take a long capitalised sentence for an MRZ', () => {
    const r = run(['THIS IS A VERY LONG HEADING IN CAPITALS WITH MANY WORDS', 'ANOTHER LONG HEADING IN CAPITALS WITH MANY WORDS TOO']);
    expect(r.by('passport')).toEqual([]);
  });
});

describe('review 11: UnionPay and S/O addresses', () => {
  it('knows the 62 prefix', () => {
    expect(knownCardPrefix('6212345678901234')).toBe(true);
    const body = '621234567890123';
    const num = body + luhnCheckDigit(body);
    expect(run([`${num}`]).by('card')).toEqual([num]);
  });
  it('masks the address after "S/O Name," when it ends in a PIN, on the same line and below', () => {
    const r = run(['S/O: Test Parent, 12 Fake Street,', 'Sampletown, Example State 560001', 'Notes follow']);
    expect(r.by('name')).toEqual(['Test Parent,']);
    expect(r.by('address')).toEqual(['12 Fake Street, Sampletown, Example State 560001']);
  });
  it('does not make an address of the rest of an S/O line that never reaches a PIN', () => {
    const r = run(['S/O: Test Parent, 12 Fake Street', 'Some other text']);
    expect(r.by('name')).toEqual(['Test Parent,']);
    expect(r.by('address')).toEqual([]);
  });
});
