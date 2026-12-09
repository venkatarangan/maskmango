import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { languageBytes, languageFile, languageString, optionalLanguages, sanitizeLanguages, suggestedLanguages } from '../../src/core/ocr/languages';
import { formatBytes } from '../../src/app/format';

const root = path.resolve(import.meta.dirname, '../..');

describe('document languages', () => {
  it('offers the eleven Indian languages of the spec, besides English', () => {
    expect(optionalLanguages.map((l) => l.name)).toEqual(['Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Marathi', 'Gujarati', 'Punjabi', 'Odia', 'Urdu']);
    expect(config.ocr.languages).toEqual(['eng']);
  });

  it('shows the real download size of each file (config bytes = the gzipped file we host)', () => {
    for (const l of optionalLanguages) {
      const file = path.join(root, 'node_modules/@tesseract.js-data', l.code, '4.0.0_best_int', languageFile(l.code));
      expect(fs.statSync(file).size, l.name).toBe(l.bytes);
    }
  });

  it('are copied by copy-assets for exactly these languages, and only English is precached', () => {
    const script = fs.readFileSync(path.join(root, 'scripts/copy-assets.mjs'), 'utf8');
    for (const l of optionalLanguages) expect(script, l.code).toContain(`'${l.code}'`);
    const vite = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
    expect(vite).toContain("'ocr/lang/eng.traineddata.gz'");
    expect(vite).not.toMatch(/'ocr\/lang\/\*/); // no wildcard: the Indian-language files stay out of the precache
    expect(vite).toContain("'vision/**'"); // ...and so do the vision engines and the model
  });

  it('builds the Tesseract language string with English first', () => {
    expect(languageString([])).toBe('eng');
    expect(languageString(['hin'])).toBe('eng+hin');
    expect(languageString(['tam', 'hin'])).toBe('eng+hin+tam'); // settings order, not click order
  });

  it('drops anything that is not a known language', () => {
    expect(sanitizeLanguages(['hin', 'xx', 'hin', 5, null, 'eng', '../etc'])).toEqual(['hin']);
    expect(sanitizeLanguages('hin')).toEqual([]);
    expect(sanitizeLanguages(undefined)).toEqual([]);
  });

  it('adds up the download size of a choice', () => {
    expect(languageBytes([])).toBe(0);
    const hin = optionalLanguages.find((l) => l.code === 'hin')!.bytes;
    const tam = optionalLanguages.find((l) => l.code === 'tam')!.bytes;
    expect(languageBytes(['hin', 'tam', 'nope'])).toBe(hin + tam);
    expect(formatBytes(hin)).toBe('1.3 MB');
  });

  it('suggests languages from the browser language list, once each, never ones already chosen', () => {
    expect(suggestedLanguages(['en-US'])).toEqual([]);
    expect(suggestedLanguages(['hi-IN', 'en']).map((l) => l.code)).toEqual(['hin']);
    expect(suggestedLanguages(['ta', 'hi_IN', 'ta-IN']).map((l) => l.code)).toEqual(['tam', 'hin']);
    expect(suggestedLanguages(['hi-IN'], ['hin'])).toEqual([]);
    expect(suggestedLanguages(['or', 'ur-PK']).map((l) => l.code)).toEqual(['ori', 'urd']);
  });
});
