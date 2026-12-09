// Every tunable default in one place (spec E4). Visitors can override some of these in Settings
// (see src/app/settings.ts); the values here stay the defaults.
export const config = {
  appName: 'MaskMango',
  siteUrl: 'https://mask.mangoidiots.com',
  repoUrl: 'https://github.com/venkatarangan/maskmango',

  limits: {
    maxFileBytes: 10 * 1024 * 1024,
    maxPages: 50,
    imageTypes: ['image/jpeg', 'image/png', 'image/webp'],
    pdfTypes: ['application/pdf'],
    // Fallback for files whose browser-reported MIME type is empty.
    extensions: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' },
  },

  ocr: { languages: ['eng'] },
  // ISO region used by phone detection when the browser locale gives none.
  defaultRegion: 'IN',

  redaction: {
    fill: '#1c1c1c', // Settings offers black or dark grey
    fillChoices: { black: '#000000', darkGrey: '#1c1c1c' },
    noise: 'medium' as NoiseLevel,
    noiseAmplitude: { low: 12, medium: 24, high: 40 }, // grey +/- levels; medium is from the spec, low/high are assumptions
    paddingRatio: 0.15, // of line height
    minPaddingPx: 3,
  },

  output: {
    format: 'same' as const, // image in -> same image type; PDF in -> flattened PDF
    jpegQuality: 0.92, // used when the original's quality cannot be read
    suffix: '-masked',
    pdf: {
      dpiMode: 'original' as DpiMode, // effective DPI of the page's main image, clamped below
      fallbackDpi: 150, // digital pages, or when unsure
      originalDpiClamp: { min: 100, max: 300 },
      presets: { small: 100, medium: 150, large: 300 },
    },
  },

  // Detection layers (spec B2). Only the defaults live here; nothing is implemented in Phase 0.
  layers: {
    vision: true, // L1: QR/barcode + faces
    ner: 'auto' as AutoSetting, // L2: on when the device is capable
    nerMinDeviceMemoryGB: 4,
    geminiNano: 'auto' as AutoSetting, // L3a: used when Chrome reports it ready
    qwen: false, // L3b: opt-in, WebGPU
    // Hugging Face is contacted only after the user enables Qwen. Pin both before Phase 4 ships.
    qwenModel: { repo: 'TODO-set-in-phase-4', revision: 'TODO-pin-commit-sha', dtype: 'q4' },
  },

  verify: { auto: false },
  theme: 'system' as 'system' | 'light' | 'dark',

  // Spec B1. `defaultOn` categories are masked unless the visitor turns them off.
  categories: [
    { id: 'aadhaar', label: 'Aadhaar number', defaultOn: true },
    { id: 'pan', label: 'PAN', defaultOn: true },
    { id: 'passport', label: 'Passport number and MRZ', defaultOn: true },
    { id: 'ssn', label: 'US Social Security number', defaultOn: true },
    { id: 'voterId', label: 'Voter ID (EPIC)', defaultOn: true },
    { id: 'drivingLicence', label: 'Driving licence number', defaultOn: true },
    { id: 'gstin', label: 'GSTIN', defaultOn: true },
    { id: 'ifsc', label: 'IFSC code', defaultOn: true },
    { id: 'bankAccount', label: 'Bank account number', defaultOn: true },
    { id: 'card', label: 'Credit or debit card', defaultOn: true },
    { id: 'phone', label: 'Phone number', defaultOn: true },
    { id: 'email', label: 'Email address', defaultOn: true },
    { id: 'dob', label: 'Date of birth', defaultOn: true },
    { id: 'name', label: 'Names', defaultOn: true },
    { id: 'address', label: 'Addresses', defaultOn: true },
    { id: 'qr', label: 'QR codes and barcodes', defaultOn: true },
    { id: 'face', label: 'Face photos', defaultOn: true },

    { id: 'nationality', label: 'Nationality or country', defaultOn: false },
    { id: 'placeOfBirth', label: 'Place of birth', defaultOn: false },
    { id: 'age', label: 'Age', defaultOn: false },
    { id: 'sex', label: 'Sex or gender', defaultOn: false },
    { id: 'height', label: 'Height', defaultOn: false },
    { id: 'weight', label: 'Weight', defaultOn: false },
    { id: 'bloodGroup', label: 'Blood group', defaultOn: false },
    { id: 'eyeColour', label: 'Eye colour', defaultOn: false },
    { id: 'identificationMarks', label: 'Identification marks', defaultOn: false },
    { id: 'religion', label: 'Religion', defaultOn: false },
    { id: 'caste', label: 'Caste or category', defaultOn: false },
    { id: 'maritalStatus', label: 'Marital status', defaultOn: false },
    { id: 'occupation', label: 'Occupation or employer', defaultOn: false },
    { id: 'issueExpiryDates', label: 'Issue and expiry dates', defaultOn: false },
    { id: 'signature', label: 'Signature (best effort)', defaultOn: false },
    { id: 'custom', label: 'Custom keywords or patterns', defaultOn: false },
  ] as const,
};

export type NoiseLevel = 'low' | 'medium' | 'high';
export type DpiMode = 'original' | 'small' | 'medium' | 'large';
export type AutoSetting = 'auto' | 'on' | 'off';
export type CategoryId = (typeof config.categories)[number]['id'];
