import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';

describe('config defaults (spec E4)', () => {
  it('has the spec limits', () => {
    expect(config.limits.maxFileBytes).toBe(10 * 1024 * 1024);
    expect(config.limits.maxPages).toBe(50);
  });

  it('defaults PDF resolution to the original, falling back to 150 DPI', () => {
    expect(config.output.pdf.dpiMode).toBe('original');
    expect(config.output.pdf.fallbackDpi).toBe(150);
    expect(config.output.pdf.presets).toEqual({ small: 100, medium: 150, large: 300 });
    expect(config.output.pdf.originalDpiClamp).toEqual({ min: 100, max: 300 });
  });

  it('has the redaction look from the spec', () => {
    expect(config.redaction.fill).toBe('#1c1c1c');
    expect(config.redaction.noise).toBe('medium');
    expect(config.redaction.noiseAmplitude.medium).toBe(24);
    expect(config.redaction.paddingRatio).toBe(0.15);
    expect(config.redaction.minPaddingPx).toBe(3);
  });

  it('keeps the AI layers at their defaults', () => {
    expect(config.layers).toMatchObject({ vision: true, ner: 'auto', geminiNano: 'auto', qwen: false });
    expect(config.verify.auto).toBe(false);
    expect(config.ocr.languages).toEqual(['eng']);
  });

  it('has unique category ids, with the B1 split between on and off', () => {
    const ids = config.categories.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const on = config.categories.filter((c) => c.defaultOn).map((c) => c.id);
    expect(on).toEqual(
      expect.arrayContaining(['aadhaar', 'pan', 'passport', 'ssn', 'phone', 'email', 'dob', 'name', 'address', 'qr', 'face']),
    );
    const off = config.categories.filter((c) => !c.defaultOn).map((c) => c.id);
    expect(off).toEqual(expect.arrayContaining(['nationality', 'bloodGroup', 'religion', 'signature', 'custom']));
    expect(on).not.toContain('religion');
  });
});
