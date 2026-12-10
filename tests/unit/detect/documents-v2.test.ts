// Document detection on small, soft, badly read cards (v0.5.0): MRZ pairing and echo, structural document-type
// detection, context-aware validation, fuzzy labels, PAN layouts, tight boxes, several OCR readings.
// Every value here is made up (the MRZ is the public ICAO specimen); layouts are synthetic.
import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import { detectReadings } from '../../../src/core/detect/readings';
import { findingBoxes, sanitiseWidths, tightWords } from '../../../src/core/detect/boxes';
import { allowedEdits, fuzzyIncludes, levenshtein, ocrDistance } from '../../../src/core/detect/fuzzy';
import { analyseMrz, FIRST_LINE, matchTd3Line2, parseMrzNames } from '../../../src/core/detect/rules/mrz';
import { dobTargets } from '../../../src/core/detect/rules/mrzEcho';
import { buildLines } from '../../../src/core/detect/text';
import { detectDocTypes, detectDocTypesAcross } from '../../../src/core/detect/templates';
import { lineView } from '../../../src/core/detect/text';
import { verhoeffCheckDigit } from '../../../src/core/detect/validators/verhoeff';
import { combineReadings } from '../../../src/core/load/passes';
import { enhanceForOcr } from '../../../src/core/ocr/enhance';
import type { CategoryId } from '../../../src/config';
import type { Word } from '../../../src/core/detect/types';
import { layout, textOf, type LineSpec } from '../helpers';

const L1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
const L2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';

function run(lines: (string | LineSpec)[], enabled: Partial<Record<CategoryId, boolean>> = {}) {
  const words = layout(lines);
  const res = detect(words, { region: 'IN', enabled });
  const by = (c: CategoryId) => res.findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds));
  return { ...res, words, by };
}
const linesOf = (specs: (string | LineSpec)[]) => buildLines(layout(specs));

describe('fuzzy matching', () => {
  it('counts look-alike substitutions as half an edit', () => {
    expect(levenshtein('name', 'mame')).toBe(1);
    expect(ocrDistance('name', 'mame')).toBe(0.5);
    expect(ocrDistance('D0B', 'DOB')).toBe(0.5);
    expect(ocrDistance('abc', 'xyz')).toBe(3);
  });
  it('allows more edits for longer words', () => {
    expect(allowedEdits(3)).toBeLessThan(allowedEdits(8));
    expect(allowedEdits(8)).toBeLessThan(allowedEdits(20));
  });
  it('finds a keyword in garbled text', () => {
    expect(fuzzyIncludes('goverrment of india', 'government')).toBe(true);
    expect(fuzzyIncludes('permanent acount number', 'permanent account')).toBe(true);
    expect(fuzzyIncludes('weather report', 'government')).toBe(false);
  });
});

describe('MRZ (fix 1)', () => {
  it('first line pattern accepts any document code letter pair, not only "P" + "<"', () => {
    expect(FIRST_LINE.test('P<IND')).toBe(true);
    expect(FIRST_LINE.test('PAIND')).toBe(true);
    expect(FIRST_LINE.test('V<UTO')).toBe(true);
    expect(FIRST_LINE.test('XXIND')).toBe(false);
  });
  it('matches a TD3 second line structurally even with letters read for digits', () => {
    const garbled = 'L898902C3GUTO74O8122F12O4159ZE184226B<<<<<10';
    const m = matchTd3Line2(garbled);
    expect(m).not.toBeNull();
    expect(m?.docNumber).toBe('L898902C3');
    expect(matchTd3Line2('THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG ONCE')).toBeNull();
  });
  it('masks both lines and parses names and date of birth', () => {
    const lines = linesOf(['Passport', L1, L2]);
    const a = analyseMrz(lines);
    expect(a.data[0].surname).toBe('ERIKSSON');
    expect(a.data[0].given).toEqual(['ANNA', 'MARIA']);
    expect(a.data[0].dob).toBe('740812');
    expect(a.data[0].docNumber).toBe('L898902C3');
    expect(a.findings.length).toBeGreaterThan(0);
  });
  it('pairs a line 1 that lost its first characters with a good line 2', () => {
    const r = run(['Passport', 'OUTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<<', L2]);
    expect(r.by('passport').length).toBeGreaterThan(0);
    expect(r.docTypes).toContain('passport');
  });
  it('a line of capital words is not an MRZ', () => {
    const r = run(['THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG ONCE']);
    expect(r.by('passport')).toEqual([]);
  });
  it('parses name fields with OCR noise between the fillers', () => {
    expect(parseMrzNames('ERIKSSON<<ANNA<MARIA<<<<<<<<<<')).toEqual({ surname: 'ERIKSSON', given: ['ANNA', 'MARIA'] });
  });
});

describe('MRZ echo (fix 2)', () => {
  const page = (extra: (string | LineSpec)[]) => run(['Passport', ...extra, L1, L2], { name: true, dob: true, passport: true });
  it('masks the printed surname, given names, number and date of birth found elsewhere on the page', () => {
    const r = page(['Surname', 'ERIKSSON', 'Given Name(s)', 'ANNA MARIA', 'Date of Birth', '12 AUG 1974', 'Passport No', 'L898902C3']);
    expect(r.by('name')).toEqual(expect.arrayContaining(['ERIKSSON', 'ANNA MARIA']));
    expect(r.by('dob')).toEqual(expect.arrayContaining(['12 AUG 1974']));
    expect(r.by('passport').some((t) => t === 'L898902C3')).toBe(true);
  });
  it('still finds them when OCR changed a character', () => {
    const r = page(['Surname', 'ER1KSSON', 'Passport No', 'L898902C8']);
    expect(r.by('name')).toContain('ER1KSSON');
    expect(r.by('passport').some((t) => t === 'L898902C8')).toBe(true);
  });
  it('does not touch the field labels', () => {
    const r = page(['Surname', 'ERIKSSON']);
    expect(r.by('name')).not.toContain('Surname');
  });
  it('writes a date of birth in both centuries', () => {
    expect(dobTargets('740812')).toEqual(['12081974', '12082074']);
  });
});

const VALID = ('23456789012' + verhoeffCheckDigit('23456789012')).replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');

describe('structural document types (fix 3)', () => {
  const types = (specs: (string | LineSpec)[]) => {
    const lines = linesOf(specs);
    return detectDocTypes({ lines, views: lines.map((l) => lineView(l)) });
  };
  it('Aadhaar front: 4-4-4 number, a date and a gender word, with no header at all', () => {
    expect(types(['Xyz Abc', 'DOB: 01/01/1990', 'MALE', VALID])).toContain('aadhaar-front');
  });
  it('Aadhaar back: relation prefix, PIN and a 4-4-4 number', () => {
    expect(types(['Address:', 'S/O: Test Parent, 12 Fake Road, Sometown 123456', VALID])).toContain('aadhaar-back');
  });
  it('PAN: five letters, four digits, a letter and a tax header', () => {
    expect(types(['INCOME TAX DEPARTMENT   GOVT. OF INDIA', 'ABCDE1234F'])).toContain('pan');
    expect(types(['lncome Tax Departmnt', 'Permanent Account Number', 'ABCDE1234F'])).toContain('pan');
  });
  it('a PAN-shaped word without any tax context is not a PAN card', () => {
    expect(types(['Order reference ABCDE1234F shipped'])).not.toContain('pan');
  });
  it('passport: an MRZ is enough', () => {
    expect(types([L1, L2])).toContain('passport');
  });
  it('judges several readings of a page together', () => {
    const a = linesOf(['Address:', 'Some Place']);
    const b = linesOf([VALID, 'Sometown 123456']);
    const page = (ls: typeof a) => ({ lines: ls, views: ls.map((l) => lineView(l)) });
    expect(detectDocTypesAcross([page(a), page(b)])).toContain('aadhaar-back');
  });
});

describe('context-aware validation (fix 4)', () => {
  it('on a PAN card, any five letters, four digits, letter is masked', () => {
    const r = run(['INCOME TAX DEPARTMENT', 'Permanent Account Number', 'ABCDE1234Z']);
    expect(r.by('pan')).toContain('ABCDE1234Z');
  });
  it('in free text the strict PAN rules are kept', () => {
    expect(run(['Ref ABCDE1234Z ok']).by('pan')).toEqual([]);
    expect(run(['Ref ABCPE1234F ok']).by('pan')).toEqual(['ABCPE1234F']);
  });
  it('on an Aadhaar card, a 4-4-4 number without a valid check digit is masked', () => {
    const r = run(['Government of India', 'Test Person', 'DOB: 01/01/1990', 'MALE', '1111 2222 3333']);
    expect(r.by('aadhaar')).toEqual(['1111 2222 3333']);
  });
  it('in free text a 12-digit run without the check digit is not an Aadhaar number', () => {
    expect(run(['Call 111122223333 now']).by('aadhaar')).toEqual([]);
  });
  it('a VID label masks the 16-digit run after it', () => {
    const r = run(['Government of India', 'Test Person', 'DOB: 01/01/1990', 'MALE', '1111 2222 3333', 'VID : 1234 5678 9012 3456']);
    expect(r.by('aadhaar').join('|')).toContain('1234 5678 9012 3456');
  });
  it('a passport number may end in 0', () => {
    const r = run(['Republic of India', 'Passport No', 'K1234560', 'Date of Birth', '01/01/1990']);
    expect(r.by('passport')).toContain('K1234560');
  });
});

describe('fuzzy labels (fix 5)', () => {
  it('reads Mame as Name and DOR as DOB', () => {
    const r = run(['Government of India', 'Mame: Test Person', 'DOR: 01/01/1990', 'MALE', '1111 2222 3333']);
    expect(r.by('name')).toContain('Test Person');
    expect(r.by('dob')).toContain('01/01/1990');
  });
  it('accepts dates written without separators after a birth label', () => {
    const r = run(['Government of India', 'Test Person', 'DOB: 01011990', 'MALE', '1111 2222 3333']);
    expect(r.by('dob')).toEqual(['01011990']);
  });
  it('drops trailing junk words (low confidence) from an address before the PIN check', () => {
    const words: Word[] = layout(['Address: 12 Fake Road Sometown 123456 xx']).map((w) => (w.text === 'xx' ? { ...w, conf: 10 } : { ...w, conf: 90 }));
    const res = detect(words, { region: 'IN' });
    const addr = res.findings.find((f) => f.category === 'address');
    expect(addr).toBeDefined();
    expect(textOf(words, addr?.wordIds)).toContain('123456');
    expect(textOf(words, addr?.wordIds)).not.toContain('xx');
  });
});

describe('PAN layouts (fix 6)', () => {
  it('old layout: the bare date above "Permanent Account Number" is the date of birth, the name is above the father line', () => {
    const r = run(['INCOME TAX DEPARTMENT', 'GOVT. OF INDIA', 'TEST PERSON', 'TEST PARENT', '01/01/1990', 'Permanent Account Number', 'ABCPE1234F', 'Signature']);
    expect(r.docTypes).toContain('pan');
    expect(r.by('dob')).toEqual(['01/01/1990']);
    expect(r.by('name')).toEqual(expect.arrayContaining(['TEST PERSON', 'TEST PARENT']));
  });
  it('new layout: name, father and date between the PAN block and "Signature"', () => {
    const r = run(['Permanent Account Number Card', 'ABCPE1234F', 'Name', 'TEST PERSON', "Father's Name", 'TEST PARENT', 'Date of Birth', '01/01/1990', 'Signature']);
    expect(r.by('pan')).toEqual(['ABCPE1234F']);
    expect(r.by('name')).toEqual(expect.arrayContaining(['TEST PERSON', 'TEST PARENT']));
    expect(r.by('dob')).toEqual(['01/01/1990']);
  });
  it('name-line eligibility ignores low-confidence junk tokens', () => {
    const words = layout(['INCOME TAX DEPARTMENT', 'TEST PERSON', '~ #', 'TEST PARENT', '01/01/1990', 'Permanent Account Number', 'ABCPE1234F']).map((w) => (/[~#]/.test(w.text) ? { ...w, conf: 5 } : { ...w, conf: 90 }));
    const r = detect(words, { region: 'IN' });
    expect(r.findings.filter((f) => f.category === 'name').map((f) => textOf(words, f.wordIds))).toEqual(expect.arrayContaining(['TEST PERSON']));
  });
});

describe('tight boxes (fix 7)', () => {
  it('drops a low-confidence speck far from the rest of the line', () => {
    const words = layout(['TEST PERSON']).map((w) => ({ ...w, conf: 90 }));
    const speck: Word = { id: 99, text: '-', bbox: { x: 600, y: 24, w: 4, h: 3 }, line: 0, conf: 20 };
    const kept = tightWords([...words, speck]);
    expect(kept.map((w) => w.text)).toEqual(['TEST', 'PERSON']);
  });
  it('keeps a low-confidence word that sits right next to the others', () => {
    const words = layout(['TEST PERSON']).map((w, i) => ({ ...w, conf: i ? 40 : 90 }));
    expect(tightWords(words).length).toBe(2);
  });
  it('boxes the value line, not the label, of a given-names label with no value on its line', () => {
    const words = layout(['Republic of India', 'Passport', 'Given Name(s)', 'ANNA MARIA', L1, L2]);
    const res = detect(words, { region: 'IN' });
    const f = res.findings.find((x) => x.category === 'name' && textOf(words, x.wordIds).includes('ANNA'));
    expect(f).toBeDefined();
    const boxes = findingBoxes(f!, words);
    const label = words.find((w) => w.text === 'Given')!;
    expect(boxes.every((b) => b.y >= label.bbox.y + label.bbox.h - 1)).toBe(true);
  });
});

describe('a label line is not a value', () => {
  it('does not take the next label line ("Employee ID:") as the value of a name label whose own value was not read', () => {
    const words = layout(['Employee Name:', 'Employee ID: EMP-0042']);
    const res = detect(words, { region: 'IN' });
    expect(res.findings.filter((f) => f.category === 'name')).toEqual([]);
  });
  it('still takes a value on the line below a label', () => {
    const words = layout(['Employee Name:', 'Anna Maria']);
    const res = detect(words, { region: 'IN' });
    expect(res.findings.some((f) => f.category === 'name' && textOf(words, f.wordIds).includes('Anna'))).toBe(true);
  });
});

describe('sanitiseWidths (word boxes far wider than their words)', () => {
  const w = (id: number, text: string, x: number, wd: number): Word => ({ id, text, bbox: { x, y: 20, w: wd, h: 20 }, line: 0, conf: 90 });
  it('puts an absurdly wide first word back next to the word on its right', () => {
    const fixed = sanitiseWidths([w(0, '0000', 14, 468), w(1, '1111', 216, 50), w(2, '2222', 280, 50)]);
    expect(fixed[0].bbox.w).toBeLessThan(70);
    expect(fixed[0].bbox.x + fixed[0].bbox.w).toBeLessThanOrEqual(216);
    expect(fixed[0].bbox.x).toBeGreaterThan(100);
    expect(fixed[1]).toBe(fixed[1]);
  });
  it('leaves sane words and short lines alone', () => {
    const ws = [w(0, '0000', 100, 50), w(1, '1111', 160, 50), w(2, '2222', 220, 50)];
    expect(sanitiseWidths(ws)).toBe(ws);
    const two = [w(0, '0000', 14, 468), w(1, '1111', 216, 50)];
    expect(sanitiseWidths(two)).toBe(two);
  });
  it('findingBoxes uses the corrected boxes', () => {
    const words = [w(0, '0000', 14, 468), w(1, '1111', 216, 50), w(2, '2222', 280, 50)];
    const boxes = findingBoxes({ category: 'aadhaar', wordIds: [0, 1, 2], source: 'rule', confidence: 0.9 }, words);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].x).toBeGreaterThan(100);
  });
  it('keeps the lines of an address apart when one block would cover the label beside the first line', () => {
    const wd = (id: number, text: string, x: number, y: number, wid: number, line: number): Word => ({ id, text, bbox: { x, y, w: wid, h: 72 }, line, conf: 90 });
    // "Address:" at the left of line one; line two (ragged) starts further left than line one's value
    const words = [wd(0, 'Address:', 80, 800, 237, 0), wd(1, '42', 333, 800, 80, 0), wd(2, 'Lane', 420, 800, 120, 0), wd(3, 'Sampletown,', 300, 890, 400, 1), wd(4, 'NY', 710, 890, 90, 1)];
    const f = { category: 'address' as const, wordIds: [1, 2, 3, 4], source: 'label' as const, confidence: 0.8 };
    expect(findingBoxes(f, words)).toHaveLength(2);
    // with nothing beside the lines they are one block
    const bare = words.filter((x) => x.id > 0);
    expect(findingBoxes(f, bare)).toHaveLength(1);
  });
  it('takes the VID label that stands before a Virtual ID into its box', () => {
    const words = [w(0, 'VID', 20, 40), w(1, '1111', 70, 50), w(2, '2222', 130, 50), w(3, '3333', 190, 50), w(4, '4444', 250, 50)];
    const f = { category: 'aadhaar' as const, wordIds: [1, 2, 3, 4], source: 'rule' as const, confidence: 0.7 };
    const [box] = findingBoxes(f, words);
    expect(box.x).toBe(20);
    // a label far away, or text that only looks similar, is left out
    const far = [w(0, 'VID', 0, 10), ...words.slice(1)];
    expect(findingBoxes(f, far)[0].x).toBe(70);
    const other = [w(0, 'VIDEO', 20, 40), ...words.slice(1)];
    expect(findingBoxes(f, other)[0].x).toBe(70);
  });
});

describe('several OCR readings (fix 11)', () => {
  const w = (id: number, text: string, x: number, y: number, line: number, conf = 90): Word => ({ id, text, bbox: { x, y, w: text.length * 10, h: 20 }, line, conf });
  it('keeps every word of the first reading and adds what only another reading saw', () => {
    const a = [w(0, 'Hello', 20, 20, 0), w(1, 'junk', 200, 20, 0, 10)];
    const b = [w(0, 'Hello', 20, 20, 0), w(1, 'World', 120, 60, 1)];
    const { words, readings } = combineReadings([a, b]);
    expect(words.map((x) => x.text)).toEqual(['Hello', 'junk', 'World']);
    expect(readings[1].toPage.get(1)).toBe(2);
    expect(readings[1].toPage.get(0)).toBe(0);
  });
  it('a clearly better reading of the same spot replaces the text shown for it', () => {
    const a = [w(0, 'hn', 100, 20, 0, 20)];
    const b = [w(0, 'AB123456', 100, 20, 0, 70)];
    const { words } = combineReadings([a, b]);
    expect(words).toHaveLength(1);
    expect(words[0].text).toBe('AB123456');
  });
  it('a sliver of the first reading (a rule read as a number, one pixel tall) does not take the real word of another reading', () => {
    const sliver: Word = { id: 0, text: '000000000000', bbox: { x: 142, y: 166, w: 22, h: 1 }, line: 0, conf: 65 };
    const real: Word = { id: 0, text: '000000000000', bbox: { x: 118, y: 149, w: 180, h: 19 }, line: 0, conf: 80 };
    const { words, readings } = combineReadings([[sliver], [real]]);
    expect(words).toHaveLength(2);
    expect(words[readings[1].toPage.get(0)!].bbox.h).toBe(19);
  });
  it('searches each reading on its own, so a number only the second reading has is still found', () => {
    const first = layout(['Government of India', 'Test Person', 'DOB: 01/01/1990', 'MALE']).map((x) => ({ ...x, conf: 90 }));
    const second = layout(['Government of India', 'Test Person', 'DOB: 01/01/1990', 'MALE', '1111 2222 3333']).map((x) => ({ ...x, conf: 90 }));
    const { words, readings } = combineReadings([first, second]);
    const res = detectReadings(readings, words, { region: 'IN' });
    const nums = res.findings.filter((f) => f.category === 'aadhaar').map((f) => textOf(words, f.wordIds));
    expect(nums).toEqual(['1111 2222 3333']);
  });
  it('enabling a second reading never loses findings of the first', () => {
    const first = layout(['Government of India', 'Test Person', 'DOB: 01/01/1990', 'MALE', '1111 2222 3333']).map((x) => ({ ...x, conf: 90 }));
    const noise = layout(['G0vernment 0f lndia', 'Tesr Pers0n']).map((x) => ({ ...x, conf: 30 }));
    const alone = detect(first, { region: 'IN' }).findings.length;
    const { words, readings } = combineReadings([first, noise]);
    expect(detectReadings(readings, words, { region: 'IN' }).findings.length).toBeGreaterThanOrEqual(alone);
  });
});

describe('enhance for OCR', () => {
  it('stretches a washed-out grey image to the full range and keeps it grey', () => {
    const w = 8;
    const h = 8;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const v = i % 2 ? 140 : 110;
      rgba.set([v, v + 3, v - 3, 255], i * 4);
    }
    enhanceForOcr(rgba, w, h);
    const grey = Array.from({ length: w * h }, (_, i) => rgba[i * 4]);
    expect(Math.max(...grey) - Math.min(...grey)).toBeGreaterThan(150);
    expect(rgba[0]).toBe(rgba[1]);
    expect(rgba[1]).toBe(rgba[2]);
  });
});
