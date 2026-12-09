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
    // Canvas safety: a page or photo bigger than this is scaled down so mobile browsers do not run out of memory.
    maxRasterPixels: 40_000_000,
  },

  ocr: {
    languages: ['eng'],
    // Preprocessing (spec A3: the long edge is reduced for OCR only; redaction stays at full resolution).
    downscaleAbove: 3000, // long edge in px: larger images are reduced for OCR...
    downscaleTo: 2500, // ...to about this
    upscaleBelow: 1000, // long edge in px: smaller images are enlarged for OCR...
    upscaleFactor: 2, // ...by this much
    // A PDF page is OCRed too when its text layer is nearly empty or a large picture covers the page.
    pdfMinTextChars: 30,
    pdfLargeImageAreaRatio: 0.25,
    // A digital page is also OCRed when a placed picture (a pasted ID photo, a scanned insert) is at least
    // this share of the page, or this many pixels on both edges as rendered.
    pdfImageMinAreaRatio: 0.03,
    pdfImageMinEdgePx: 150,
    pdfMaxImageRegions: 4, // more pictures than this: OCR the whole page instead of one region each
    disposeWhenHiddenMs: 30_000, // the OCR worker is released after the page has been hidden this long
    mergeIou: 0.5, // OCR words overlapping a text-layer word by more than this are dropped
  },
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
    producer: 'MaskMango', // the only metadata a masked PDF carries
    pdf: {
      jpegQuality: 0.85, // each page is stored as one JPEG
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

  // Label proximity rules (Phase 1). Distances are in multiples of the line height.
  detect: {
    addressMaxLines: 6, // an address continues over at most this many lines
    digitWindowWords: 6, // a number split into groups may be this many words long (plus stray digits around it)
    addressLineGapFactor: 1.5, // a larger vertical gap ends an address block
    valueGapFactor: 3, // a larger horizontal gap ends a label's value on the same line
    sameLineFactor: 0.6, // words whose centres differ by less than this x height share a line
  },

  // Review (Phase 2): editing the masks of a finished document.
  review: {
    // Original page rasters are held as bitmaps up to this many pixels in total (4 bytes each); further
    // pages are kept as lossless PNGs and decoded when needed.
    keepBitmapPixels: 48_000_000,
    minBoxPx: 6, // a drawn box must be at least this many screen pixels wide and tall
    hitSlopPx: 4, // extra reach (screen pixels) around a mask for finger and pen taps (never for a mouse)
    dragThresholdPx: 6, // a pointer that moves more than this (screen pixels) is drawing, not tapping
    zoomSteps: [1, 1.5, 2, 3, 4],
    displayMaxPixels: 16_000_000, // size limit of the on-screen canvas
    redrawDebounceMs: 60,
    prebuildDelayMs: 1500, // the download file is prepared in the background this long after the last edit
    prebuildOnPhoneWhileEditing: false, // phones wait until Edit mode is left (a build competes with the finger for memory and CPU)
    highlightMs: 1600, // how long the boxes changed by Undo or Redo stay highlighted
    keyboardBoxStepPx: 8, // arrow keys move or resize a keyboard-drawn box by this many screen pixels
    historyLimit: 200,
  },

  // Double-check (spec C3): the output file is read again with a second OCR pass tuned for sensitivity.
  verify: {
    auto: false,
    upscale: 1.5, // the output page is enlarged this much before OCR...
    binarise: true, // ...and turned into pure black and white
    maxLongEdge: 4200, // OCR input is capped at this many pixels on its long edge
    leakConfidence: 60, // an OCR word above this confidence under a mask means text shows through
    leakOverlap: 0.3, // share of the word that must lie on the mask
    excludeOverlap: 0.3, // a finding mostly inside a region the user chose to show is not reported
    thumbMaxWidth: 360,
  },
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
