import { describe, expect, it } from 'vitest';
import { verhoeffCheckDigit, verhoeffValid } from '../../../src/core/detect/validators/verhoeff';
import { luhnCheckDigit, luhnValid } from '../../../src/core/detect/validators/luhn';
import { checkTd1Line1, checkTd2Line2, checkTd3Line2, mrzCheckDigit, mrzFieldValid } from '../../../src/core/detect/validators/mrz-check';
import { gstinCheckChar, gstinChecksumValid } from '../../../src/core/detect/validators/gstin';

describe('Verhoeff', () => {
  it('matches the textbook example (236 -> 3)', () => {
    expect(verhoeffCheckDigit('236')).toBe('3');
    expect(verhoeffValid('2363')).toBe(true);
    expect(verhoeffValid('2364')).toBe(false);
  });
  it('round-trips for generated 12-digit numbers and detects any single-digit error', () => {
    for (const body of ['23456789012', '98765432101', '50000000001']) {
      const full = body + verhoeffCheckDigit(body);
      expect(verhoeffValid(full)).toBe(true);
      for (let i = 0; i < full.length; i++) {
        const wrong = full.slice(0, i) + ((Number(full[i]) + 1) % 10) + full.slice(i + 1);
        expect(verhoeffValid(wrong)).toBe(false);
      }
    }
  });
  it('rejects non-digits', () => {
    expect(verhoeffValid('23O3')).toBe(false);
    expect(verhoeffValid('')).toBe(false);
  });
});

describe('Luhn', () => {
  it('accepts the standard test card numbers', () => {
    for (const n of ['4111111111111111', '5555555555554444', '378282246310005', '6011111111111117']) expect(luhnValid(n)).toBe(true);
  });
  it('rejects a changed digit and non-digits', () => {
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('4111 1111 1111 1111')).toBe(false);
  });
  it('builds check digits', () => {
    expect(luhnCheckDigit('411111111111111')).toBe('1');
  });
});

describe('MRZ check digits (ICAO 9303 specimen)', () => {
  const line2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';
  it('computes the specimen digits', () => {
    expect(mrzCheckDigit('L898902C3')).toBe(6);
    expect(mrzCheckDigit('740812')).toBe(2);
    expect(mrzCheckDigit('120415')).toBe(9);
    expect(mrzFieldValid('<<<<<<<<<<<<<<', '<')).toBe(true);
    expect(mrzFieldValid('ABC', '<')).toBe(false);
  });
  it('validates all five TD3 checks of the specimen line and fails a tampered one', () => {
    expect(checkTd3Line2(line2)).toEqual({ checked: 5, valid: 5 });
    expect(checkTd3Line2(line2.replace('L898902C3', 'L898902C4')).valid).toBeLessThan(5);
    expect(checkTd3Line2('short').checked).toBe(0);
  });
  it('has TD1 and TD2 layouts', () => {
    expect(checkTd1Line1('I<UTOD231458907<<<<<<<<<<<<<<<')).toEqual({ checked: 1, valid: 1 });
    expect(checkTd2Line2('D231458907UTO7408122F1204159<<<<<<<6')).toEqual({ checked: 3, valid: 3 });
  });
});

describe('GSTIN checksum', () => {
  it('accepts the published sample and rejects a changed character', () => {
    expect(gstinChecksumValid('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinChecksumValid('27AAPFU0939F1ZW')).toBe(false);
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
  });
});
