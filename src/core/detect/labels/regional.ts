// Regional-language label dictionaries (spec B4): the words that sit next to a value on Indian cards and
// forms, in the 11 languages Settings can add (Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi,
// Gujarati, Punjabi, Odia, Urdu). They are used whether or not that language's OCR file is installed: a PDF's
// text layer carries them, and OCR may read a printed label even without the language.
//
// NATIVE-SPEAKER REVIEW IS WELCOME. The spellings follow what is printed on Aadhaar, PAN, Voter ID and
// driving licence cards and common bank forms, written from reference, not by a native reader of every
// script. A wrong or missing form only costs recall (a label is not recognised), never a wrong mask. To
// correct or add a form, edit the lists below; tests/unit/detect/regional.test.ts checks each language.
//
// Each entry lists the label wordings per field. A space inside a wording matches any amount of
// whitespace (OCR splits and joins words freely). ZWJ/ZWNJ are removed before matching (see normalise.ts),
// so write the plain letters.
import type { HintKind, LabelDef } from './dictionary';
import { normaliseText } from '../normalise';

export interface RegionalLabels {
  lang: string; // tesseract language code
  name: string;
  /** Name of the language's script users, for tests and docs. */
  rtl?: boolean;
  fields: {
    name: string[];
    /** Father's / mother's / husband's / wife's name. */
    relation: string[];
    address: string[];
    /** Date of birth and year of birth. */
    dob: string[];
    gender: string[];
    male: string[];
    female: string[];
    other: string[];
    mobile: string[];
    signature: string[];
  };
}

export const regionalLabels: RegionalLabels[] = [
  {
    lang: 'hin',
    name: 'Hindi',
    fields: {
      name: ['नाम'],
      relation: ['पिता का नाम', 'माता का नाम', 'पति का नाम', 'पत्नी का नाम', 'अभिभावक का नाम', 'पिता/पति का नाम', 'पिता / पति का नाम'],
      address: ['पता'],
      dob: ['जन्म तिथि', 'जन्मतिथि', 'जन्म वर्ष', 'जन्म की तारीख', 'जन्म तारीख'],
      gender: ['लिंग'],
      male: ['पुरुष', 'पुरूष', 'मर्द'],
      female: ['महिला', 'स्त्री', 'औरत'],
      other: ['ट्रांसजेंडर', 'किन्नर'],
      mobile: ['मोबाइल नंबर', 'मोबाइल', 'मोबाईल', 'फोन', 'दूरभाष'],
      signature: ['हस्ताक्षर', 'दस्तखत', 'दस्तख़त'],
    },
  },
  {
    lang: 'mar',
    name: 'Marathi',
    fields: {
      name: ['नाव', 'नांव'],
      relation: ['वडिलांचे नाव', 'वडीलांचे नाव', 'आईचे नाव', 'पतीचे नाव', 'पत्नीचे नाव'],
      address: ['पत्ता'],
      dob: ['जन्म तारीख', 'जन्मतारीख', 'जन्म दिनांक', 'जन्म तिथी', 'जन्म वर्ष'],
      gender: ['लिंग'],
      male: ['पुरुष'],
      female: ['महिला', 'स्त्री'],
      other: ['तृतीयपंथी', 'ट्रान्सजेंडर'],
      mobile: ['मोबाईल क्रमांक', 'मोबाईल', 'मोबाइल', 'भ्रमणध्वनी'],
      signature: ['स्वाक्षरी', 'सही', 'हस्ताक्षर'],
    },
  },
  {
    lang: 'tam',
    name: 'Tamil',
    fields: {
      name: ['பெயர்'],
      relation: ['தந்தை பெயர்', 'தந்தையின் பெயர்', 'கணவர் பெயர்', 'கணவரின் பெயர்', 'தாயின் பெயர்', 'மனைவி பெயர்', 'பாதுகாவலர் பெயர்'],
      address: ['முகவரி'],
      dob: ['பிறந்த தேதி', 'பிறந்த வருடம்', 'பிறந்த ஆண்டு', 'பிறப்பு ஆண்டு', 'பிறந்த நாள்', 'பிறந்தநாள்'],
      gender: ['பாலினம்', 'பாலீனம்'],
      male: ['ஆண்'],
      female: ['பெண்'],
      other: ['திருநங்கை', 'மூன்றாம் பாலினம்'],
      mobile: ['கைபேசி', 'கைப்பேசி', 'மொபைல் எண்', 'மொபைல்', 'அலைபேசி', 'தொலைபேசி'],
      signature: ['கையொப்பம்', 'கையெழுத்து'],
    },
  },
  {
    lang: 'tel',
    name: 'Telugu',
    fields: {
      name: ['పేరు'],
      relation: ['తండ్రి పేరు', 'భర్త పేరు', 'తల్లి పేరు', 'భార్య పేరు'],
      address: ['చిరునామా'],
      dob: ['పుట్టిన తేదీ', 'పుట్టిన తేది', 'పుట్టిన సంవత్సరం', 'జన్మ తేదీ'],
      gender: ['లింగం'],
      male: ['పురుషుడు', 'పురుషులు', 'మగ'],
      female: ['స్త్రీ', 'మహిళ', 'ఆడ'],
      other: ['ట్రాన్స్‌జెండర్', 'ట్రాన్స్జెండర్'],
      mobile: ['మొబైల్ నంబర్', 'మొబైల్', 'ఫోన్', 'చరవాణి'],
      signature: ['సంతకం'],
    },
  },
  {
    lang: 'kan',
    name: 'Kannada',
    fields: {
      name: ['ಹೆಸರು'],
      relation: ['ತಂದೆಯ ಹೆಸರು', 'ತಂದೆ ಹೆಸರು', 'ಗಂಡನ ಹೆಸರು', 'ಪತಿಯ ಹೆಸರು', 'ತಾಯಿಯ ಹೆಸರು', 'ಪತ್ನಿಯ ಹೆಸರು'],
      address: ['ವಿಳಾಸ'],
      dob: ['ಜನ್ಮ ದಿನಾಂಕ', 'ಹುಟ್ಟಿದ ದಿನಾಂಕ', 'ಜನ್ಮ ವರ್ಷ', 'ಹುಟ್ಟಿದ ವರ್ಷ'],
      gender: ['ಲಿಂಗ'],
      male: ['ಪುರುಷ', 'ಗಂಡು'],
      female: ['ಮಹಿಳೆ', 'ಸ್ತ್ರೀ', 'ಹೆಣ್ಣು'],
      other: ['ತೃತೀಯ ಲಿಂಗ'],
      mobile: ['ಮೊಬೈಲ್ ಸಂಖ್ಯೆ', 'ಮೊಬೈಲ್', 'ದೂರವಾಣಿ'],
      signature: ['ಸಹಿ'],
    },
  },
  {
    lang: 'mal',
    name: 'Malayalam',
    fields: {
      name: ['പേര്'],
      relation: ['പിതാവിന്റെ പേര്', 'അച്ഛന്റെ പേര്', 'ഭർത്താവിന്റെ പേര്', 'മാതാവിന്റെ പേര്', 'ഭാര്യയുടെ പേര്'],
      address: ['വിലാസം'],
      dob: ['ജനനത്തീയതി', 'ജനന തീയതി', 'ജനനതീയതി', 'ജനന വർഷം'],
      gender: ['ലിംഗം'],
      male: ['പുരുഷൻ', 'ആൺ'],
      female: ['സ്ത്രീ', 'പെൺ'],
      other: ['ട്രാൻസ്ജെൻഡർ'],
      mobile: ['മൊബൈൽ നമ്പർ', 'മൊബൈൽ', 'ഫോൺ'],
      signature: ['ഒപ്പ്'],
    },
  },
  {
    lang: 'ben',
    name: 'Bengali',
    fields: {
      name: ['নাম'],
      relation: ['পিতার নাম', 'বাবার নাম', 'স্বামীর নাম', 'মাতার নাম', 'মায়ের নাম', 'স্ত্রীর নাম'],
      address: ['ঠিকানা'],
      dob: ['জন্ম তারিখ', 'জন্মতারিখ', 'জন্ম সাল', 'জন্মের বছর', 'জন্ম বছর'],
      gender: ['লিঙ্গ'],
      male: ['পুরুষ'],
      female: ['মহিলা', 'নারী'],
      other: ['তৃতীয় লিঙ্গ', 'ট্রান্সজেন্ডার'],
      mobile: ['মোবাইল নম্বর', 'মোবাইল', 'ফোন'],
      signature: ['স্বাক্ষর'],
    },
  },
  {
    lang: 'guj',
    name: 'Gujarati',
    fields: {
      name: ['નામ'],
      relation: ['પિતાનું નામ', 'પતિનું નામ', 'માતાનું નામ', 'પત્નીનું નામ'],
      address: ['સરનામું', 'સરનામુ'],
      dob: ['જન્મ તારીખ', 'જન્મતારીખ', 'જન્મ વર્ષ', 'જન્મનું વર્ષ'],
      gender: ['લિંગ', 'જાતિ'],
      male: ['પુરુષ', 'પુરૂષ'],
      female: ['સ્ત્રી', 'મહિલા'],
      other: ['ટ્રાન્સજેન્ડર'],
      mobile: ['મોબાઇલ નંબર', 'મોબાઇલ', 'મોબાઈલ', 'ફોન'],
      signature: ['સહી'],
    },
  },
  {
    lang: 'pan',
    name: 'Punjabi',
    fields: {
      name: ['ਨਾਮ', 'ਨਾਂ'],
      relation: ['ਪਿਤਾ ਦਾ ਨਾਮ', 'ਪਿਤਾ ਦਾ ਨਾਂ', 'ਪਤੀ ਦਾ ਨਾਮ', 'ਮਾਤਾ ਦਾ ਨਾਮ', 'ਪਤਨੀ ਦਾ ਨਾਮ'],
      address: ['ਪਤਾ'],
      dob: ['ਜਨਮ ਮਿਤੀ', 'ਜਨਮ ਤਾਰੀਖ', 'ਜਨਮ ਦੀ ਮਿਤੀ', 'ਜਨਮ ਸਾਲ'],
      gender: ['ਲਿੰਗ'],
      male: ['ਮਰਦ', 'ਪੁਰਸ਼', 'ਪੁਰਖ'],
      female: ['ਔਰਤ', 'ਇਸਤਰੀ', 'ਮਹਿਲਾ'],
      other: ['ਟਰਾਂਸਜੈਂਡਰ'],
      mobile: ['ਮੋਬਾਈਲ ਨੰਬਰ', 'ਮੋਬਾਈਲ', 'ਮੋਬਾਇਲ', 'ਫ਼ੋਨ', 'ਫੋਨ'],
      signature: ['ਦਸਤਖਤ', 'ਦਸਤਖ਼ਤ', 'ਹਸਤਾਖਰ'],
    },
  },
  {
    lang: 'ori',
    name: 'Odia',
    fields: {
      name: ['ନାମ'],
      relation: ['ପିତାଙ୍କ ନାମ', 'ସ୍ୱାମୀଙ୍କ ନାମ', 'ମାତାଙ୍କ ନାମ', 'ପତ୍ନୀଙ୍କ ନାମ'],
      address: ['ଠିକଣା'],
      dob: ['ଜନ୍ମ ତାରିଖ', 'ଜନ୍ମତାରିଖ', 'ଜନ୍ମ ବର୍ଷ'],
      gender: ['ଲିଙ୍ଗ'],
      male: ['ପୁରୁଷ'],
      female: ['ମହିଳା', 'ସ୍ତ୍ରୀ'],
      other: ['ଟ୍ରାନ୍ସଜେଣ୍ଡର'],
      mobile: ['ମୋବାଇଲ ନମ୍ବର', 'ମୋବାଇଲ', 'ଫୋନ'],
      signature: ['ଦସ୍ତଖତ', 'ସ୍ୱାକ୍ଷର'],
    },
  },
  {
    lang: 'urd',
    name: 'Urdu',
    rtl: true,
    fields: {
      name: ['نام'],
      relation: ['والد کا نام', 'والدہ کا نام', 'شوہر کا نام', 'بیوی کا نام', 'ولدیت'],
      address: ['پتہ', 'پتا'],
      dob: ['تاریخ پیدائش', 'سال پیدائش', 'تاریخِ پیدائش'],
      gender: ['جنس'],
      male: ['مرد'],
      female: ['عورت', 'خاتون'],
      other: ['خواجہ سرا', 'ٹرانسجینڈر'],
      mobile: ['موبائل نمبر', 'موبائل', 'فون'],
      signature: ['دستخط'],
    },
  },
];

/** "a b" -> a regex source where the space is any whitespace; also the word order reversed for right-to-left scripts. */
function source(term: string, rtl: boolean): string[] {
  const words = normaliseText(term).split(/\s+/).filter(Boolean);
  const join = (w: string[]) => w.join('\\s*');
  return rtl && words.length > 1 ? [join(words), join([...words].reverse())] : [join(words)];
}

const sources = (terms: string[], rtl: boolean) => terms.flatMap((t) => source(t, rtl));

/** Label definitions for the engine: names, relations, addresses, DOB and mobile hints, gender, signature. */
export function regionalLabelDefs(): LabelDef[] {
  const defs: LabelDef[] = [];
  for (const r of regionalLabels) {
    const rtl = r.rtl === true;
    const f = r.fields;
    defs.push(
      { id: `name-relation-${r.lang}`, kind: 'name', category: 'name', patterns: sources(f.relation, rtl) },
      { id: `name-${r.lang}`, kind: 'name', category: 'name', anchored: true, patterns: sources(f.name, rtl) },
      { id: `address-${r.lang}`, kind: 'address', category: 'address', patterns: sources(f.address, rtl) },
      { id: `h-dob-${r.lang}`, kind: 'hint', hint: 'dob' as HintKind, patterns: sources(f.dob, rtl) },
      { id: `h-phone-${r.lang}`, kind: 'hint', hint: 'phone' as HintKind, patterns: sources(f.mobile, rtl) },
      { id: `sex-${r.lang}`, kind: 'value', category: 'sex', maxWords: 2, patterns: sources(f.gender, rtl) },
      { id: `h-signature-${r.lang}`, kind: 'hint', hint: 'signature' as HintKind, patterns: sources(f.signature, rtl) },
    );
  }
  return defs;
}

/** Regex source matching any gender word (male, female, other) in any listed language: for the Aadhaar front template. */
export function genderWordsPattern(): string {
  const words = regionalLabels.flatMap((r) => [...r.fields.male, ...r.fields.female, ...r.fields.other]).map((w) => normaliseText(w).replace(/\s+/g, '\\s*'));
  return [...new Set(words)].join('|');
}
