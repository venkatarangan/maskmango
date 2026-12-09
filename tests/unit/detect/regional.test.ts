import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import { regionalLabels, regionalLabelDefs } from '../../../src/core/detect/labels/regional';
import { buildLines } from '../../../src/core/detect/text';
import { findLabelsInLine } from '../../../src/core/detect/labels/engine';
import { config } from '../../../src/config';
import { layout, textOf } from '../helpers';

const idsOn = (text: string) => findLabelsInLine(buildLines(layout([text]))[0]).map((o) => o.def.id);

describe('regional label dictionaries', () => {
  it('cover exactly the languages Settings offers', () => {
    expect(regionalLabels.map((r) => r.lang).sort()).toEqual(config.ocr.optionalLanguages.map((l) => l.code).sort());
  });

  it('give every language every field, with no empty wording', () => {
    for (const r of regionalLabels) {
      for (const [field, terms] of Object.entries(r.fields)) {
        expect(terms.length, `${r.lang} ${field}`).toBeGreaterThan(0);
        for (const t of terms) expect(t.trim(), `${r.lang} ${field}`).not.toBe('');
      }
    }
  });

  it('compile into label definitions that are valid regular expressions', () => {
    const defs = regionalLabelDefs();
    expect(defs.length).toBe(regionalLabels.length * 7);
    for (const d of defs) for (const p of d.patterns) expect(() => new RegExp(p, 'iu'), d.id).not.toThrow();
  });

  for (const r of regionalLabels) {
    describe(r.name, () => {
      const f = r.fields;
      it('finds the name label and masks the name after it', () => {
        const words = layout([`${f.name[0]}: Test Person`]);
        const { findings } = detect(words, { region: 'IN' });
        const name = findings.find((x) => x.category === 'name');
        expect(name && textOf(words, name.wordIds)).toBe('Test Person');
      });
      it("finds the father's / husband's name label", () => {
        const words = layout([`${f.relation[0]}: Test Parent`]);
        const { findings } = detect(words, { region: 'IN' });
        const name = findings.find((x) => x.category === 'name');
        expect(name && textOf(words, name.wordIds)).toBe('Test Parent');
      });
      it('finds the address label and the lines that follow it up to the PIN', () => {
        const words = layout([`${f.address[0]}: 42 Specimen Lane,`, '  Testville 560001']);
        const { findings } = detect(words, { region: 'IN' });
        const addr = findings.find((x) => x.category === 'address');
        expect(addr, 'address found').toBeDefined();
        expect(textOf(words, addr!.wordIds)).toContain('560001');
      });
      it('knows the date-of-birth label: a date after it is a date of birth', () => {
        const words = layout([`${f.dob[0]}: 01/01/1990`]);
        const { findings } = detect(words, { region: 'IN' });
        expect(findings.some((x) => x.category === 'dob')).toBe(true);
      });
      it('knows the mobile label: ten digits after it are a phone number', () => {
        const words = layout([`${f.mobile[0]}: 98765 43210`]);
        const { findings } = detect(words, { region: 'IN' });
        expect(findings.some((x) => x.category === 'phone')).toBe(true);
      });
      it('reads the gender label as a label', () => {
        // Hindi's own entry in dictionary.ts (id "sex") may win a tie with the regional one: either is the label
        expect(idsOn(`${f.gender[0]}: ${f.male[0]}`).some((id) => id === 'sex' || id === `sex-${r.lang}`)).toBe(true);
      });
      it('lists the signature label as a hint, not a value', () => {
        expect(idsOn(`${f.signature[0]}:`).some((id) => id.startsWith('h-signature'))).toBe(true);
        const words = layout([`${f.signature[0]}: Test Person`]);
        expect(detect(words, { region: 'IN', enabled: { signature: true } }).findings.some((x) => x.category === 'name')).toBe(false);
      });
    });
  }

  it('does not mistake a Hindi word that only contains a label for the label', () => {
    // "नामांकन" (enrolment) starts with नाम but is a different word
    expect(idsOn('नामांकन संख्या 1234')).toEqual([]);
  });
});

describe('bilingual labels on one line', () => {
  it('names after "नाम / Name:" give one name', () => {
    const words = layout(['नाम / Name: Test Person']);
    const { findings } = detect(words, { region: 'IN' });
    expect(findings.filter((x) => x.category === 'name').map((x) => textOf(words, x.wordIds))).toEqual(['Test Person']);
  });
  it('the Aadhaar front template reads Marathi, Tamil and Telugu date-of-birth lines too', () => {
    for (const dob of ['जन्म तारीख', 'பிறந்த தேதி', 'పుట్టిన తేదీ']) {
      const words = layout(['Government of India', 'Test Person', `${dob} / DOB: 01/01/1990`, '2345 6789 0124']);
      const { docTypes } = detect(words, { region: 'IN' });
      expect(docTypes, dob).toContain('aadhaar-front');
    }
  });
});
