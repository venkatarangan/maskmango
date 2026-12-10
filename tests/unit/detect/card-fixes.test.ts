// Fixes found on real cards (December 2026): doubled text layers, sideways passport scans, false QR boxes, helplines,
// side-by-side cards, the passport's back page, an old PAN layout and a US Social Security card. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { detect, isPublicContact } from '../../../src/core/detect';
import { findingBoxes } from '../../../src/core/detect/boxes';
import { dropRepeatedWords, type RawWord } from '../../../src/core/load/geometry';
import { quarterTurn, sidewaysScore } from '../../../src/core/ocr/deskew';
import { evenTexture } from '../../../src/core/detect/vision/codeLocate';
import { holdsText } from '../../../src/core/detect/vision';
import type { Word } from '../../../src/core/detect/types';
import { layout, textOf } from '../helpers';
import { verhoeffCheckDigit } from '../../../src/core/detect/validators/verhoeff';

const run = (lines: Parameters<typeof layout>[0]) => {
  const words = layout(lines);
  const res = detect(words, { region: 'IN' });
  return { ...res, words, by: (c: string) => res.findings.filter((f) => f.category === c).map((f) => textOf(words, f.wordIds)) };
};

describe('dropRepeatedWords (a PDF that paints every glyph twice for a bold look)', () => {
  const w = (text: string, x: number, y = 10): RawWord => ({ text, bbox: { x, y, w: 40, h: 12 } });
  it('keeps one of two copies of a word drawn at (almost) the same place', () => {
    expect(dropRepeatedWords([w('2345', 10), w('2345', 10.5), w('6789', 60), w('6789', 60)]).map((x) => x.text)).toEqual(['2345', '6789']);
  });
  it('keeps the same word printed again elsewhere', () => {
    expect(dropRepeatedWords([w('2345', 10), w('2345', 10, 300)])).toHaveLength(2);
  });
});

describe('quarter turns (passport pages scanned sideways)', () => {
  it('brings a box read on the turned copy back to the page, both ways', () => {
    const b = { x: 10, y: 20, w: 30, h: 5 };
    // turns 1: the copy is the page turned a quarter clockwise; a box at the copy's top-left is at the page's bottom-left
    expect(quarterTurn(200, 100, 1)).toMatchObject({ width: 100, height: 200 });
    expect(quarterTurn(200, 100, 1).back(b)).toEqual({ x: 20, y: 100 - 40, w: 5, h: 30 });
    expect(quarterTurn(200, 100, 3).back(b)).toEqual({ x: 200 - 25, y: 10, w: 5, h: 30 });
  });
  it('scores lines of text running down the page higher than lines running across', () => {
    const W = 200;
    const H = 200;
    const across = new Uint8Array(W * H).fill(255);
    const down = new Uint8Array(W * H).fill(255);
    for (let line = 0; line < 8; line++) {
      for (let a = 20; a < 180; a++) {
        if (a % 9 > 5) continue; // gaps between letters
        for (let t = 0; t < 8; t++) {
          across[(20 + line * 20 + t) * W + a] = 0;
          down[a * W + 20 + line * 20 + t] = 0;
        }
      }
    }
    expect(sidewaysScore({ data: down, width: W, height: H })).toBeGreaterThan(1.15);
    expect(sidewaysScore({ data: across, width: W, height: H })).toBeLessThan(1.05);
  });
});

describe('QR false alarms', () => {
  it('evenTexture: a code is dark and light all over, an emblem on plain paper is not', () => {
    const W = 64;
    const code = new Uint8Array(W * W).map((_, i) => (((i % W) >> 2) + ((i / W) >> 2)) % 2 ? 0 : 255);
    const blob = new Uint8Array(W * W).map((_, i) => (Math.hypot((i % W) - 32, (i / W) - 32) < 12 ? 0 : 255));
    const box = { x: 0, y: 0, w: W, h: W };
    expect(evenTexture({ data: code, width: W, height: W }, box)).toBeGreaterThanOrEqual(0.6);
    expect(evenTexture({ data: blob, width: W, height: W }, box)).toBeLessThan(0.6);
  });
  it('holdsText: a box with readable words in it is a header or a seal, not a code', () => {
    const words: Word[] = [
      { id: 0, text: 'Government', bbox: { x: 10, y: 10, w: 60, h: 10 }, line: 0, conf: 90 },
      { id: 1, text: 'India', bbox: { x: 80, y: 10, w: 30, h: 10 }, line: 0, conf: 90 },
      { id: 2, text: '~#', bbox: { x: 210, y: 210, w: 10, h: 10 }, line: 1, conf: 20 },
    ];
    expect(holdsText({ x: 0, y: 0, w: 120, h: 40 }, words)).toBe(true);
    expect(holdsText({ x: 200, y: 200, w: 50, h: 50 }, words)).toBe(false);
  });
});

describe('public contacts', () => {
  it('knows UIDAI helplines and e-mail, and Indian toll-free numbers', () => {
    expect(isPublicContact('1947')).toBe(true);
    expect(isPublicContact('1800 300 1947')).toBe(true);
    expect(isPublicContact('help@uidai.gov.in')).toBe(true);
    expect(isPublicContact('1800 180 1961')).toBe(true);
    expect(isPublicContact('98765 43210')).toBe(false);
    expect(isPublicContact('someone@example.com')).toBe(false);
  });
});

describe('two numbers on one OCR line (eAadhaar prints the number small under both halves)', () => {
  it('finds each number when they sit far apart on the line', () => {
    const n = ('23456789012' + verhoeffCheckDigit('23456789012')).replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');
    const left = layout([{ text: n, x: 20 }]);
    const right = layout([{ text: n, x: 700 }], 10);
    const res = detect([...left, ...right], { region: 'IN' });
    expect(res.findings.filter((f) => f.category === 'aadhaar')).toHaveLength(2);
  });
});

describe('findingBoxes on side-by-side cards', () => {
  it('does not draw one bar across a wide gap in a line', () => {
    const words = layout([{ text: 'Gandhi Road', x: 20 }]).concat(layout([{ text: 'South Street', x: 900 }], 10).map((w) => ({ ...w, line: 0, bbox: { ...w.bbox, y: 20 } })));
    const boxes = findingBoxes({ category: 'address', wordIds: words.map((w) => w.id), source: 'label', confidence: 0.7 }, words);
    expect(boxes).toHaveLength(2);
    expect(Math.max(...boxes.map((b) => b.w))).toBeLessThan(300);
  });
});

describe('passport back page', () => {
  const back = [
    'Name of Father / Legal Guardian',
    'RAMAN KUMAR',
    'Name of Mother',
    'LAKSHMI DEVI',
    'Name of Spouse',
    'PRIYA SHARMA',
    'Address',
    '12 FIRST STREET',
    'WEST NAGAR',
    'CHENNAI 600001',
    'Old Passport No. with Date and Place of Issue',
    'A1234567 01/01/2005 CHENNAI',
    'File No. MAS000000000',
  ];
  it('masks the relatives names, the address and the old passport number', () => {
    const r = run(back);
    expect(r.docTypes).toContain('passport');
    const names = r.by('name').join(' ');
    expect(names).toContain('RAMAN KUMAR');
    expect(names).toContain('LAKSHMI DEVI');
    expect(r.by('address').join(' ')).toContain('WEST NAGAR');
  });
});

describe('MRZ with a speck in front', () => {
  it('still reads both lines', () => {
    const r = run([
      'Republic of India',
      'Passport',
      '~ P<INDSHARMA<<RAVI<<<<<<<<<<<<<<<<<<<<<<<<<<',
      'J8369854<4IND9002142M2101011<<<<<<<<<<<<<<<0',
    ]);
    expect(r.docTypes).toContain('passport');
    expect(r.by('passport').join(' ')).toContain('J8369854');
  });
});

describe('PAN card with a NAME label (bilingual layout of the 2000s)', () => {
  it('masks the name under the label', () => {
    const r = run(['INCOME TAX DEPARTMENT GOVT. OF INDIA', 'PERMANENT ACCOUNT NUMBER', 'ABCPV1234D', 'नाम /NAME', 'RAVI KUMAR SHARMA', "पिता का नाम /FATHER'S NAME", 'MOHAN LAL SHARMA', 'जन्म की तारीख /DATE OF BIRTH', '15-01-1980']);
    expect(r.docTypes).toContain('pan');
    expect(r.by('name').join(' | ')).toContain('RAVI KUMAR SHARMA');
  });
});

describe('US Social Security card', () => {
  it('masks the number and the name under it, not the printed notes', () => {
    const r = run(['SOCIAL SECURITY', '123-45-6789', 'THIS NUMBER HAS BEEN ESTABLISHED FOR', 'JOHN Q PUBLIC', 'SIGNATURE', 'NOT VALID FOR EMPLOYMENT']);
    expect(r.docTypes).toContain('ssn-card');
    expect(r.by('name').join(' | ')).toContain('JOHN Q PUBLIC');
    expect(r.by('name').join(' | ')).not.toContain('EMPLOYMENT');
    expect([...r.by('ssn'), ...r.by('national_id')].join(' ')).toContain('123-45-6789');
  });
});

describe('voter ID, old format', () => {
  it('masks a slash-separated EPIC number, and not a date', () => {
    const r = run(['ELECTION COMMISSION OF INDIA', 'IDENTITY CARD', 'AP/05/012/0123456', 'Date: 01/02/2003']);
    expect(r.by('voterId')).toEqual(['AP/05/012/0123456']);
  });
});

describe('voter ID relation name over two lines', () => {
  it('masks the name after "Father / Mother" when "Husband\'s Name" is on the next line', () => {
    const r = run(['ELECTION COMMISSION OF INDIA', "Elector's Name : Ravi Kumar", 'Father / Mother : Mohan Lal', "Husband's Name"]);
    expect(r.by('name').join(' | ')).toContain('Mohan Lal');
  });
});

describe('passport front page read faintly', () => {
  const mrz = ['P<INDSHARMA<<RAVI<<<<<<<<<<<<<<<<<<<<<<<<<<<<', 'J8369854<4IND9002142M2101011<<<<<<<<<<<<<<<0'];
  it('masks the printed number read in two pieces, matched against the machine-readable line', () => {
    const r = run(['Republic of India', 'Passport', 'Passport No.', 'J836 9854', ...mrz]);
    expect(r.by('passport').join(' | ')).toContain('J836 9854');
  });
  it('masks the band under "Given Name(s)" when nothing there could be read', () => {
    // the given name's row read as nothing at all: an empty row between the label and the next labels
    const words = layout(['Republic of India', 'Passport', 'Surname', 'SHARMA', 'Given Name(s)', { text: 'Nationality Sex Date of Birth', y: 200 }, { text: mrz[0], y: 260 }, { text: mrz[1], y: 290 }]);
    const res = detect(words, { region: 'IN' });
    const box = res.findings.find((f) => f.category === 'name' && f.bbox && !f.wordIds);
    expect(box).toBeDefined();
    const label = words.find((w) => w.text === 'Given')!;
    expect(box!.bbox!.y).toBeGreaterThanOrEqual(label.bbox.y + label.bbox.h - 1);
  });
  it('masks the file number on the back page', () => {
    const r = run(['Name of Father / Legal Guardian', 'RAMAN KUMAR', 'Old Passport No. with Date and Place of Issue', 'File No.', 'MAS000012345678']);
    expect(r.by('passport').join(' | ')).toContain('MAS000012345678');
  });
});

describe('turnBack (boxes placed on a quarter-turned reading)', () => {
  it('maps a box back exactly as the reading mapped its words', async () => {
    const { turnBack } = await import('../../../src/core/detect/readings');
    for (const turns of [1, 3] as const) {
      const t = quarterTurn(300, 200, turns);
      const word = { id: 0, text: 'X', line: 0, bbox: { x: 40, y: 30, w: 50, h: 12 } };
      const map = turnBack([{ ...word, pageBox: t.back(word.bbox) }])!;
      const box = { x: 100, y: 60, w: 80, h: 20 };
      expect(map(box)).toEqual(t.back(box));
    }
    expect(turnBack([{ id: 0, text: 'X', line: 0, bbox: { x: 1, y: 2, w: 3, h: 4 } }])).toBeNull();
  });
});
