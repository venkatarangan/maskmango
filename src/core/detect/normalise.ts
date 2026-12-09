// Text normalisation applied to every word before the detectors see it. Displayed or masked pixels are never
// affected: only the strings the rules match against.

/**
 * Zero-based digit blocks of the scripts our cards use. Each block is ten consecutive code points from
 * its zero: Devanagari (Hindi, Marathi), Bengali, Gurmukhi (Punjabi), Gujarati, Odia, Tamil, Telugu, Kannada,
 * Malayalam, and the Arabic-Indic digits used with Urdu (both the Arabic and the Persian/Urdu forms).
 */
const DIGIT_ZEROS = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0660, 0x06f0];

/** Indic and Arabic-Indic digits to ASCII 0-9, so Aadhaar, phone and date rules see the same digits as for English text. */
export function normaliseDigits(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let mapped: string | null = null;
    if (cp >= 0x0660) {
      for (const zero of DIGIT_ZEROS) {
        if (cp >= zero && cp < zero + 10) {
          mapped = String(cp - zero);
          break;
        }
      }
    }
    out += mapped ?? ch;
  }
  return out;
}

/** Joiners that OCR and fonts add or drop at will; they never change which word it is. */
const JOINERS = /[‌‍‎‏‪-‮﻿]/g;

/** NFC, no joiners / direction marks, ASCII digits: the form text is matched in. Label patterns go through the same function. */
export function normaliseText(text: string): string {
  return normaliseDigits(text.normalize('NFC').replace(JOINERS, ''));
}
