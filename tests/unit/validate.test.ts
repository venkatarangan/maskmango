import { describe, expect, it } from 'vitest';
import { validateFile } from '../../src/app/validate';
import { formatBytes } from '../../src/app/format';

const MB = 1024 * 1024;

describe('validateFile', () => {
  it('accepts images and PDFs within the limit', () => {
    expect(validateFile({ name: 'a.png', size: 1000, type: 'image/png' })).toEqual({ ok: true, kind: 'image', mime: 'image/png' });
    expect(validateFile({ name: 'a.pdf', size: 10 * MB, type: 'application/pdf' })).toMatchObject({ ok: true, kind: 'pdf' });
  });

  it('falls back to the extension when the browser gives no type', () => {
    expect(validateFile({ name: 'Scan.JPG', size: 5, type: '' })).toMatchObject({ ok: true, kind: 'image', mime: 'image/jpeg' });
  });

  it('rejects files over 10 MB, naming both sizes', () => {
    const r = validateFile({ name: 'big.png', size: 11 * MB, type: 'image/png' });
    expect(r).toEqual({ ok: false, message: 'This file is 11 MB. The limit is 10 MB.' });
  });

  it('rejects unsupported types and empty files', () => {
    expect(validateFile({ name: 'a.gif', size: 5, type: 'image/gif' }).ok).toBe(false);
    expect(validateFile({ name: 'a.docx', size: 5, type: '' }).ok).toBe(false);
    expect(validateFile({ name: 'a.png', size: 0, type: 'image/png' }).ok).toBe(false);
  });
});

describe('formatBytes', () => {
  it('formats sizes', () => {
    expect(formatBytes(12)).toBe('12 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1.5 * MB)).toBe('1.5 MB');
  });
});
