import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import { normaliseDigits, normaliseText } from '../../../src/core/detect/normalise';
import { layout } from '../helpers';

// Zero of each script's digit block, in the order the code lists them.
const SCRIPTS: Record<string, string> = {
  Devanagari: '०१२३४५६७८९',
  Bengali: '০১২৩৪৫৬৭৮৯',
  Gurmukhi: '੦੧੨੩੪੫੬੭੮੯',
  Gujarati: '૦૧૨૩૪૫૬૭૮૯',
  Odia: '୦୧୨୩୪୫୬୭୮୯',
  Tamil: '௦௧௨௩௪௫௬௭௮௯',
  Telugu: '౦౧౨౩౪౫౬౭౮౯',
  Kannada: '೦೧೨೩೪೫೬೭೮೯',
  Malayalam: '൦൧൨൩൪൫൬൭൮൯',
  'Arabic-Indic': '٠١٢٣٤٥٦٧٨٩',
  'Persian / Urdu': '۰۱۲۳۴۵۶۷۸۹',
};

describe('digit normalisation', () => {
  for (const [script, digits] of Object.entries(SCRIPTS)) {
    it(`turns ${script} digits into 0-9`, () => {
      expect(normaliseDigits(digits)).toBe('0123456789');
    });
  }
  it('leaves letters, ASCII digits and punctuation alone', () => {
    expect(normaliseDigits('Test 12/05/1990, नाम')).toBe('Test 12/05/1990, नाम');
  });
  it('removes joiners and direction marks, and composes the text', () => {
    expect(normaliseText('क‍्ष‌')).toBe('क्ष');
    expect(normaliseText('‏نام‎')).toBe('نام');
    expect(normaliseText('é')).toBe('é');
  });
  it('is applied before the rules: an Aadhaar number in Devanagari digits is found', () => {
    // 2345 6789 0124 is a valid synthetic Aadhaar number (Verhoeff check digit)
    const words = layout(['आधार: २३४५ ६७८९ ०१२४']);
    const { findings } = detect(words, { region: 'IN' });
    expect(findings.some((f) => f.category === 'aadhaar')).toBe(true);
  });
  it('masks a phone number written in Hindi digits next to a Hindi label', () => {
    const words = layout(['मोबाइल नंबर: ९८७६५ ४३२१०']);
    const { findings } = detect(words, { region: 'IN' });
    const phone = findings.find((f) => f.category === 'phone');
    expect(phone?.wordIds?.length).toBe(2);
  });
  it('keeps word ids and boxes: only the text the rules read changes', () => {
    const words = layout(['जन्म तिथि: ०१/०१/१९९०']);
    const { findings } = detect(words, { region: 'IN' });
    const dob = findings.find((f) => f.category === 'dob')!;
    expect(dob.wordIds!.every((id) => words.some((w) => w.id === id))).toBe(true);
    expect(words.at(-1)!.text).toBe('०१/०१/१९९०'); // the input is not changed
  });
});
