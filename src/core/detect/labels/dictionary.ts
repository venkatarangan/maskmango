// Label dictionary: the words that sit next to a value on a form or ID card. English plus the Hindi
// labels that appear on bilingual Indian cards (the text layer of a PDF carries them even when OCR is
// English-only), and the other ten Indian languages from regional.ts (native-speaker review welcome).
// Data only: the proximity engine is in engine.ts.
import type { CategoryId } from '../../../config';
import { regionalLabelDefs } from './regional';

/** Number-bearing labels that make a nearby number acceptable to a rule (e.g. "A/c No" -> bank account). */
export type HintKind = 'aadhaar' | 'pan' | 'passport' | 'ssn' | 'dl' | 'voter' | 'gstin' | 'ifsc' | 'account' | 'card' | 'phone' | 'dob' | 'signature' | 'plate';

export interface LabelDef {
  id: string;
  /** Regex sources, matched case-insensitively against the line text. Boundaries are added for you. */
  patterns: string[];
  /** 'value' labels mask the text that follows them; 'hint' labels only help number rules. */
  kind: 'name' | 'address' | 'value' | 'hint';
  category?: CategoryId;
  hint?: HintKind;
  /** Mask at most this many words after the label. */
  maxWords?: number;
  /** S/O, D/O ...: the value ends at the first comma. */
  untilComma?: boolean;
  /** Plain "Name": only counts at the start of a line or before ":" / "-", and not after these words. */
  anchored?: boolean;
  /** Words that, directly before the label, mean it is not what we want ("Bank Address"... "Email Address"). */
  notAfter?: string[];
}

const AP = "['’`]?";

const baseLabelDefs: LabelDef[] = [
  // ---- names ----
  {
    id: 'name-relation',
    kind: 'name',
    category: 'name',
    patterns: [
      `(?:father|mother|husband|wife|spouse|guardian|parent)${AP}s?\\s*name`,
      '(?:legal\\s+)?guardian',
      'name\\s+of\\s+(?:the\\s+)?(?:father|mother|husband|wife|spouse|(?:legal\\s+)?guardian|parent)',
      `(?:elector|relation|holder|applicant|employee|candidate|customer|patient|student|nominee|beneficiary|cardholder|card\\s+holder|account\\s+holder)${AP}s?\\s*name`,
      'पिता\\s*का\\s*नाम',
      'माता\\s*का\\s*नाम',
      'पति\\s*का\\s*नाम',
      'पत्नी\\s*का\\s*नाम',
    ],
  },
  {
    id: 'name-parts',
    kind: 'name',
    category: 'name',
    patterns: ['(?:full|first|last|middle|given|family)\\s*names?(?:\\s*\\(s\\))?', 'sur\\s*name'],
  },
  { id: 'name', kind: 'name', category: 'name', anchored: true, patterns: ['name', 'नाम'], notAfter: ['company', 'bank', 'branch', 'business', 'account', 'file', 'document', 'product', 'item', 'school', 'college', 'university', 'organisation', 'organization', 'domain', 'user', 'host', 'street', 'city', 'place', 'ship', 'trade', 'brand'] },
  { id: 'name-so', kind: 'name', category: 'name', untilComma: true, maxWords: 5, patterns: ['[sdwc$]\\s*/\\s*[o0]', '[sdwc]\\.\\s*o\\.?'] },

  // ---- address ----
  {
    id: 'address',
    kind: 'address',
    category: 'address',
    notAfter: ['email', 'e-mail', 'mail', 'ip', 'web', 'url', 'site', 'mac', 'bitcoin', 'wallet'],
    patterns: ['(?:permanent|present|current|residential|correspondence|communication|mailing|home|postal|registered)\\s+address', 'address(?:\\s*line\\s*\\d)?', 'पता'],
  },

  // ---- hints for number rules ----
  { id: 'h-aadhaar', kind: 'hint', hint: 'aadhaar', patterns: ['aadhaar(?:\\s*(?:no|number|card))?', 'aadhar(?:\\s*(?:no|number|card))?', 'uid(?:ai)?(?:\\s*no)?', 'vid', 'virtual\\s+id', 'आधार(?:\\s*(?:संख्या|नंबर))?', 'enrolment\\s*no'] },
  { id: 'h-pan', kind: 'hint', hint: 'pan', patterns: ['permanent\\s+account\\s+number', 'pan(?:\\s*(?:no|number|card))?'] },
  { id: 'h-passport', kind: 'hint', hint: 'passport', patterns: ['passport\\s*(?:no|number|num|#)?', 'पासपोर्ट\\s*(?:संख्या|नंबर)?'] },
  { id: 'h-ssn', kind: 'hint', hint: 'ssn', patterns: ['ssn', 'social\\s+security(?:\\s*(?:no|number|#))?'] },
  { id: 'h-dl', kind: 'hint', hint: 'dl', patterns: ['driv(?:ing|er)\\s*licen[cs]e(?:\\s*(?:no|number|#))?', 'd\\.?\\s?l\\.?\\s*(?:no|number|#)', 'licen[cs]e\\s*(?:no|number|#)'] },
  { id: 'h-voter', kind: 'hint', hint: 'voter', patterns: ['epic(?:\\s*(?:no|number))?', 'voter\\s*id(?:\\s*(?:no|number))?', 'elector\\s+photo\\s+identity\\s+card'] },
  { id: 'h-gstin', kind: 'hint', hint: 'gstin', patterns: ['gstin', 'gst\\s*(?:no|number|reg(?:istration)?(?:\\s*no)?)'] },
  { id: 'h-ifsc', kind: 'hint', hint: 'ifsc', patterns: ['ifsc(?:\\s*code)?'] },
  { id: 'h-account', kind: 'hint', hint: 'account', patterns: ['a\\s*/\\s*c(?:\\s*(?:no|number|#))?', 'acc(?:ount|t)?\\.?\\s*(?:no|number|num|#)', 'acc(?:ount|t)(?=\\s*[:\\-–#]|\\s+\\d{9,18}(?!\\d))', 'bank\\s*account(?:\\s*(?:no|number))?', 'खाता\\s*(?:संख्या|नंबर)?'] },
  { id: 'h-card', kind: 'hint', hint: 'card', patterns: ['(?:credit|debit|atm)\\s*card(?:\\s*(?:no|number|#))?', 'card\\s*(?:no|number|#)'] },
  { id: 'h-phone', kind: 'hint', hint: 'phone', patterns: ['phone(?:\\s*(?:no|number|num))?', 'mobile(?:\\s*(?:no|number|num|phone))?', 'mob(?:\\.|ile)?(?:\\s*(?:no|number))?', 'tel(?:ephone)?(?:\\s*(?:no|number))?', 'contact(?:\\s*(?:no|number|num|details))?', 'cell(?:\\s*(?:no|number))?', 'ph\\.?\\s*(?:no|number)?', 'मोबाइल(?:\\s*(?:नंबर))?', 'फोन'] },
  { id: 'h-plate', kind: 'hint', hint: 'plate', patterns: ['vehi?cle\\s*(?:no|number|num|reg(?:istration)?(?:\\s*(?:no|number))?)', 'veh\\.?\\s*(?:no|number)', 'reg(?:istration)?\\.?\\s*(?:no|number|num)', 'number\\s*plate', 'licen[cs]e\\s*plate'] },
  { id: 'h-dob', kind: 'hint', hint: 'dob', patterns: ['d\\.?\\s?o\\.?\\s?b\\.?', 'date\\s+of\\s+birth', 'birth\\s*date', 'birthdate', 'year\\s+of\\s+birth', 'yob', 'born(?:\\s+on)?', 'जन्म\\s*(?:की\\s*)?(?:तिथि|तिथी|वर्ष|तारीख)', 'जन्मतिथि'] },

  // ---- optional categories (off unless the visitor turns them on in Settings) ----
  { id: 'sex', kind: 'value', category: 'sex', maxWords: 2, patterns: ['sex', 'gender', 'लिंग'] },
  { id: 'age', kind: 'value', category: 'age', maxWords: 2, patterns: ['age(?:\\s+as\\s+on)?'] },
  { id: 'height', kind: 'value', category: 'height', maxWords: 3, patterns: ['height', 'ht'] },
  { id: 'weight', kind: 'value', category: 'weight', maxWords: 3, patterns: ['weight', 'wt'] },
  { id: 'nationality', kind: 'value', category: 'nationality', maxWords: 3, patterns: ['nationality', 'country\\s+of\\s+(?:citizenship|birth|residence)', 'citizenship'] },
  { id: 'placeOfBirth', kind: 'value', category: 'placeOfBirth', maxWords: 5, patterns: ['place\\s+of\\s+birth', 'birth\\s*place', 'pob'] },
  { id: 'bloodGroup', kind: 'value', category: 'bloodGroup', maxWords: 2, patterns: ['blood\\s*(?:group|type)', 'bg'] },
  { id: 'eyeColour', kind: 'value', category: 'eyeColour', maxWords: 2, patterns: ['eyes?(?:\\s*colou?r)?'] },
  { id: 'identificationMarks', kind: 'value', category: 'identificationMarks', maxWords: 8, patterns: ['identification\\s+marks?', 'identity\\s+marks?', 'id\\s+marks?'] },
  { id: 'religion', kind: 'value', category: 'religion', maxWords: 3, patterns: ['religion'] },
  { id: 'caste', kind: 'value', category: 'caste', maxWords: 3, patterns: ['caste', 'community', 'category'] },
  { id: 'maritalStatus', kind: 'value', category: 'maritalStatus', maxWords: 2, patterns: ['marital\\s+status', 'civil\\s+status'] },
  { id: 'occupation', kind: 'value', category: 'occupation', maxWords: 6, patterns: ['occupation', 'profession', 'employer', 'designation'] },
  {
    id: 'issueExpiryDates',
    kind: 'value',
    category: 'issueExpiryDates',
    maxWords: 4,
    patterns: ['date\\s+of\\s+(?:issue|expiry)', 'issue\\s+date', 'expiry\\s+date', 'expires?(?:\\s+on)?', 'valid\\s+(?:until|upto|up\\s+to|till|thru)', 'issued\\s+on'],
  },
];

/**
 * Signature labels (English). Only used to find where to look for handwriting when the optional Signature
 * category is on; the label itself is never masked.
 */
const signatureDefs: LabelDef[] = [
  {
    id: 'h-signature',
    kind: 'hint',
    hint: 'signature',
    patterns: ["(?:holder|applicant|customer|candidate|employee|authori[sz]ed\\s+signatory)(?:['’`]?s)?\\s+signature", 'signature(?:\\s+of\\s+(?:the\\s+)?[a-z]+)?', 'signed(?:\\s+by)?', 'sign(?:ature)?\\.?', 'sig\\.', 'authori[sz]ed\\s+signator(?:y|ies)'],
  },
];

export const labelDefs: LabelDef[] = [...baseLabelDefs, ...regionalLabelDefs(), ...signatureDefs];
