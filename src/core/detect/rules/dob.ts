import { each, type Rule, type RuleHit } from './types';

const MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
const MON = '(?:0?[1-9]|1[0-2])';
const YEAR = '(?:19|20)\\d{2}';
const YY = '\\d{2}'; // two-digit years are accepted because a birth label always precedes (see below)
// "/", "." or "-" with optional spaces around them ("12 / 05 / 1990"), or plain spaces ("12 05 1990").
const SEP = '(?:\\s*[/.\\-]\\s*|\\s+)';

const DATES = [
  new RegExp(`(?<![\\d/.-])${DAY}${SEP}${MON}${SEP}${YEAR}(?![\\d])`), // 31/12/1990, 31 / 12 / 1990, 31 12 1990
  new RegExp(`(?<![\\d/.-])${MON}${SEP}${DAY}${SEP}${YEAR}(?![\\d])`), // 12/31/1990
  new RegExp(`(?<![\\d/.-])${YEAR}${SEP}${MON}${SEP}${DAY}(?![\\d])`), // 1990-12-31
  new RegExp(`(?<![\\d])${DAY}(?:st|nd|rd|th)?[ -]?${MONTH}\\.?,?[ -]?${YEAR}(?![\\d])`, 'i'), // 31 Dec 1990
  new RegExp(`(?<![A-Za-z])${MONTH}\\.? ${DAY}(?:st|nd|rd|th)?,? ${YEAR}(?![\\d])`, 'i'), // Dec 31, 1990
];
// Two-digit years. The caller only accepts a hit that sits right after a DOB label.
const DATES_YY = [
  new RegExp(`(?<![\\d/.-])${DAY}${SEP}${MON}${SEP}${YY}(?![\\d])`), // 31/12/90
  new RegExp(`(?<![\\d/.-])${MON}${SEP}${DAY}${SEP}${YY}(?![\\d])`), // 12/31/90
  new RegExp(`(?<![\\d])${DAY}(?:st|nd|rd|th)?[ -]?${MONTH}\\.?,?[ -]?${YY}(?![\\d])`, 'i'), // 31 Dec 90
  new RegExp(`(?<![A-Za-z])${MONTH}\\.? ${DAY}(?:st|nd|rd|th)?,? ${YY}(?![\\d])`, 'i'), // Dec 31, 90
];
// Separators lost or mixed up by OCR ("0711/1965", "15 081994", "00000000"): only trusted right after a birth label.
const DATES_LOOSE = [new RegExp('(?<![\\d/.-])\\d{2}[/.\\- ]?\\d{2}[/.\\- ]?\\d{4}(?![\\d])')];
const YEAR_ONLY = new RegExp(`(?<![\\d/.-])${YEAR}(?![\\d/.-])`);

// Dates of birth are only recognised right after a birth label (DOB, Date of Birth, Year of Birth,
// जन्म ...). A bare date elsewhere on a page is not personal on its own.
export const dob: Rule = {
  id: 'dob',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    for (const re of DATES) {
      for (const { start, end } of each(re, text)) {
        if (ctx.hint('dob', start)) hits.push({ category: 'dob', start, end, confidence: 0.95 });
      }
    }
    for (const re of DATES_LOOSE) {
      for (const { start, end } of each(re, text)) {
        if (ctx.hint('dob', start) && !hits.some((h) => h.start < end && start < h.end)) hits.push({ category: 'dob', start, end, confidence: 0.8 });
      }
    }
    for (const re of DATES_YY) {
      for (const { start, end } of each(re, text)) {
        if (ctx.hint('dob', start) && !hits.some((h) => h.start < end && start < h.end)) hits.push({ category: 'dob', start, end, confidence: 0.85 });
      }
    }
    for (const { start, end } of each(YEAR_ONLY, text)) {
      if (ctx.hint('dob', start) && !hits.some((h) => h.start < end && start < h.end)) hits.push({ category: 'dob', start, end, confidence: 0.8 });
    }
    return hits;
  },
};
