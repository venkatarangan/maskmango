// What a recognised kind of document must have masked, checked against what is masked. Detection is best effort:
// when the page is plainly an Aadhaar card, a PAN card or a passport but the number, the name or the date of birth
// was not found (or was switched off), saying so is worth more than silence. Pure: a document kind and the
// items of the review, in; sentences for the person, out.
import type { DocType } from '../detect/templates';
import type { CategoryId } from '../detect/types';

/** The part of an item that matters here. */
export interface CoverageItem {
  category: CategoryId | 'manual' | string;
  /** Masked in the output right now. */
  masked: boolean;
  /** The machine-readable lines of a passport. */
  field?: string;
}

interface Need {
  /** How the person would say it: "an Aadhaar number". */
  what: string;
  met: (items: CoverageItem[]) => boolean;
}

const has = (category: string, field?: string) => (items: CoverageItem[]) => items.some((i) => i.masked && i.category === category && (field === undefined || i.field === field));
const hasPlain = (category: string) => (items: CoverageItem[]) => items.some((i) => i.masked && i.category === category && i.field === undefined);

const NAMES: Record<string, string> = {
  'aadhaar-front': 'an Aadhaar card',
  'aadhaar-back': 'the back of an Aadhaar card',
  pan: 'a PAN card',
  passport: 'a passport',
  voter: 'a voter ID card',
};

const NEEDS: Record<string, (items: CoverageItem[]) => Need[]> = {
  'aadhaar-front': () => [
    { what: 'Aadhaar number', met: has('aadhaar') },
    { what: 'name', met: has('name') },
    { what: 'date of birth', met: has('dob') },
    { what: 'face photo', met: has('face') },
  ],
  // The address; and the QR code when one is on the page (found by a decoder or by its look).
  'aadhaar-back': (items) => [{ what: 'address', met: has('address') }, ...(items.some((i) => i.category === 'qr') ? [{ what: 'QR code', met: has('qr') }] : [])],
  pan: () => [
    { what: 'PAN', met: has('pan') },
    { what: 'name', met: has('name') },
    { what: 'date of birth', met: has('dob') },
  ],
  // The page with the photo: number, the two machine-readable lines, names and date of birth. The address page has none of these: its address.
  passport: (items) => {
    const addressPage = !items.some((i) => i.field === 'mrz' || i.category === 'dob' || i.category === 'name') && items.some((i) => i.category === 'address');
    return addressPage
      ? [{ what: 'address', met: has('address') }]
      : [
          { what: 'passport number', met: hasPlain('passport') },
          { what: 'machine-readable lines', met: has('passport', 'mrz') },
          { what: 'name', met: has('name') },
          { what: 'date of birth', met: has('dob') },
        ];
  },
};

export interface CoverageWarning {
  docType: DocType;
  /** What is missing: ["Aadhaar number", "date of birth"]. */
  missing: string[];
  text: string;
}

const list = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`);

/** One warning per recognised kind of document that lacks a masked required field. Nothing for kinds without a spec. `drawnBoxes`: masks drawn by hand. */
export function coverageWarnings(docTypes: readonly DocType[], items: readonly CoverageItem[], drawnBoxes = 0): CoverageWarning[] {
  const out: CoverageWarning[] = [];
  for (const docType of new Set(docTypes)) {
    const needs = NEEDS[docType]?.([...items]);
    if (!needs) continue;
    // Each box the person drew by hand stands in for one missing field ("draw a box if needed"): they have looked.
    const missing = needs.filter((n) => !n.met([...items])).map((n) => n.what).slice(drawnBoxes);
    if (!missing.length) continue;
    // An Aadhaar front page photographed with its back (two cards on one image) is judged on both: the sentence names the card it is about.
    out.push({ docType, missing, text: `This looks like ${NAMES[docType] ?? 'an ID document'}, but no ${list(missing)} was masked. Please check, and draw a box if needed.` });
  }
  return out;
}
