// ICAO 9303 check digits for machine readable zones (passports and ID cards).
const WEIGHTS = [7, 3, 1];

function charValue(ch: string): number {
  if (ch >= '0' && ch <= '9') return ch.charCodeAt(0) - 48;
  if (ch >= 'A' && ch <= 'Z') return ch.charCodeAt(0) - 55; // A=10 ... Z=35
  return 0; // '<' counts as zero
}

/** Check digit (0-9) of an MRZ field. */
export function mrzCheckDigit(field: string): number {
  let sum = 0;
  for (let i = 0; i < field.length; i++) sum += charValue(field[i]) * WEIGHTS[i % 3];
  return sum % 10;
}

/** True when `check` (a digit, or '<' for an empty field) matches the field. */
export function mrzFieldValid(field: string, check: string): boolean {
  if (check === '<') return /^<*$/.test(field);
  return /^\d$/.test(check) && mrzCheckDigit(field) === Number(check);
}

export interface MrzCheckResult {
  /** How many check digits were present and how many of them matched. */
  checked: number;
  valid: number;
}

/**
 * Checks the check digits of a TD3 (passport, 2 x 44) second line: passport number, date of birth,
 * expiry, personal number and the composite digit. Other lengths use their own layouts; for those
 * only the structure is checked by the caller.
 */
export function checkTd3Line2(line: string): MrzCheckResult {
  const out = { checked: 0, valid: 0 };
  if (line.length !== 44) return out;
  const tests: [string, string][] = [
    [line.slice(0, 9), line[9]],
    [line.slice(13, 19), line[19]],
    [line.slice(21, 27), line[27]],
    [line.slice(28, 42), line[42]],
    [line.slice(0, 10) + line.slice(13, 20) + line.slice(21, 43), line[43]],
  ];
  for (const [field, check] of tests) {
    out.checked++;
    if (mrzFieldValid(field, check)) out.valid++;
  }
  return out;
}

/** TD1 (ID card, 3 x 30) first line: document number check digit. */
export function checkTd1Line1(line: string): MrzCheckResult {
  const out = { checked: 0, valid: 0 };
  if (line.length !== 30) return out;
  out.checked = 1;
  if (mrzFieldValid(line.slice(5, 14), line[14])) out.valid = 1;
  return out;
}

/** TD2 (2 x 36) second line: document number, birth date, expiry. */
export function checkTd2Line2(line: string): MrzCheckResult {
  const out = { checked: 0, valid: 0 };
  if (line.length !== 36) return out;
  for (const [field, check] of [
    [line.slice(0, 9), line[9]],
    [line.slice(13, 19), line[19]],
    [line.slice(21, 27), line[27]],
  ] as [string, string][]) {
    out.checked++;
    if (mrzFieldValid(field, check)) out.valid++;
  }
  return out;
}
