import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import { buildLines } from '../../../src/core/detect/text';
import { findLabelsInLine } from '../../../src/core/detect/labels/engine';
import type { CategoryId } from '../../../src/config';
import { layout, textOf, type LineSpec } from '../helpers';

function run(lines: (string | LineSpec)[], enabled: Partial<Record<CategoryId, boolean>> = {}) {
  const words = layout(lines);
  const { findings } = detect(words, { region: 'IN', enabled });
  const by = (c: CategoryId) => findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds));
  return { words, findings, by };
}

describe('label dictionary', () => {
  const labelsOf = (text: string) => findLabelsInLine(buildLines(layout([text]))[0]).map((o) => o.def.id);
  it('prefers the longer label ("Father\'s Name" is not a plain Name)', () => {
    expect(labelsOf("Father's Name: Test Parent")).toEqual(['name-relation']);
    expect(labelsOf('Name of Mother: Test Parent')).toEqual(['name-relation']);
    expect(labelsOf('Given Name(s)')).toEqual(['name-parts']);
  });
  it('knows the Hindi labels of bilingual cards', () => {
    expect(labelsOf('नाम / Name: Test Person')).toEqual(['name', 'name']);
    expect(labelsOf('पिता का नाम')).toEqual(['name-relation']);
    expect(labelsOf('जन्म तिथि / DOB: 01/01/1990')).toEqual(['h-dob', 'h-dob']);
    expect(labelsOf('पता: 12 Fake Street')).toEqual(['address']);
  });
  it('skips look-alike words that are not field labels', () => {
    expect(labelsOf('Company name: Example Traders')).toEqual([]);
    expect(labelsOf('Email address: a@b.co')).toEqual([]);
    expect(labelsOf('Please state the name of the company')).toEqual([]);
  });
});

describe('names by label', () => {
  it('takes the rest of the line after the label and ":"', () => {
    expect(run(['Name: Test Person']).by('name')).toEqual(['Test Person']);
    expect(run(['Full Name - Test Q Person']).by('name')).toEqual(['Test Q Person']);
    expect(run(['Name:Test']).by('name')).toEqual(['Name:Test']);
  });
  it('takes the line below when the label stands alone', () => {
    expect(run(['Surname', 'PERSON', 'Given Name(s)', 'TEST QUINN']).by('name')).toEqual(['PERSON', 'TEST QUINN']);
  });
  it('does not follow the label to a line that is not under it', () => {
    const r = run(['Name', { text: 'Somewhere else entirely', x: 600, y: 60 }]);
    expect(r.by('name')).toEqual([]);
  });
  it('stops at the next label on the line and at big gaps', () => {
    expect(run(['Name: Test Person   Employee ID EMP-001']).by('name')).toEqual(['Test Person']);
    expect(run(['Name: Test Person DOB: 01/01/1990']).by('name')).toEqual(['Test Person']);
  });
  it('catches relation names and S/O D/O W/O C/O', () => {
    expect(run(["Father's Name: Test Parent"]).by('name')).toEqual(['Test Parent']);
    expect(run(['Husband Name Test Spouse']).by('name')).toEqual(['Test Spouse']);
    expect(run(['S/O: Test Parent, 12 Fake Street']).by('name')).toEqual(['Test Parent,']);
    expect(run(['D/O Test Parent']).by('name')).toEqual(['Test Parent']);
  });
  it('handles a bilingual label with the translation first', () => {
    expect(run(['नाम / Name: Test Person']).by('name')).toEqual(['Test Person']);
    expect(run(['Surname / Nom', 'PERSON']).by('name')).toEqual(['PERSON']);
  });
  it('rejects values that are not names', () => {
    expect(run(['Name: 12345']).by('name')).toEqual([]);
    expect(run(['Name of the shop']).by('name')).toEqual([]);
    expect(run(['Name:']).by('name')).toEqual([]);
  });
  it('can be switched off', () => {
    expect(run(['Name: Test Person'], { name: false }).by('name')).toEqual([]);
  });
});

describe('addresses by label', () => {
  it('runs from the label to the PIN line, inclusive', () => {
    const r = run(['Address: 12 Fake Street', 'Sample Nagar', 'Testville - 560001', 'Phone number is below']);
    expect(r.by('address')).toEqual(['12 Fake Street Sample Nagar Testville - 560001']);
  });
  it('works when the label stands alone on its line', () => {
    const r = run(['Address', '12 Fake Street', 'Sample Nagar, Testville', 'Karnataka 560001', 'Signature']);
    expect(r.by('address')).toEqual(['12 Fake Street Sample Nagar, Testville Karnataka 560001']);
  });
  it('ends at a US ZIP', () => {
    const r = run(['Address: 1 Example Way', 'Sampletown, ST 12345', 'After the address']);
    expect(r.by('address')).toEqual(['1 Example Way Sampletown, ST 12345']);
  });
  it('ends at a vertical gap larger than 1.5 lines', () => {
    const r = run(['Address: 12 Fake Street', 'Sample Nagar', { text: 'Far below, unrelated', y: 200 }]);
    expect(r.by('address')).toEqual(['12 Fake Street Sample Nagar']);
  });
  it('is capped at six lines', () => {
    const r = run(['Address: l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8']);
    expect(r.by('address')[0].split(' ')).toHaveLength(6);
  });
  it('ends at the next labelled field', () => {
    const r = run(['Address: 12 Fake Street', 'Sample Nagar', 'Mobile: 9876543210']);
    expect(r.by('address')).toEqual(['12 Fake Street Sample Nagar']);
    expect(r.by('phone')).toEqual(['9876543210']);
  });
  it('does not take an e-mail address label for a postal address', () => {
    expect(run(['Email address: test@example.com', 'Thanks']).by('address')).toEqual([]);
  });
});

describe('optional categories', () => {
  const card = ['Sex: Male', 'Nationality: Utopian', 'Height 170 cm', 'Blood Group: B+', 'Religion: Example'];
  it('are off by default', () => {
    const r = run(card);
    for (const c of ['sex', 'nationality', 'height', 'bloodGroup', 'religion'] as CategoryId[]) expect(r.by(c)).toEqual([]);
  });
  it('mask the value after the label when enabled', () => {
    const r = run(card, { sex: true, nationality: true, height: true, bloodGroup: true, religion: true });
    expect(r.by('sex')).toEqual(['Male']);
    expect(r.by('nationality')).toEqual(['Utopian']);
    expect(r.by('height')).toEqual(['170 cm']);
    expect(r.by('bloodGroup')).toEqual(['B+']);
    expect(r.by('religion')).toEqual(['Example']);
  });
  it('cover place of birth and issue/expiry dates', () => {
    const r = run(['Place of Birth: Testville', 'Date of Expiry: 01/01/2030'], { placeOfBirth: true, issueExpiryDates: true });
    expect(r.by('placeOfBirth')).toEqual(['Testville']);
    expect(r.by('issueExpiryDates')).toEqual(['01/01/2030']);
  });
});
