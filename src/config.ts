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
    languages: ['eng'], // always on; Settings can add the ones in `optionalLanguages`
    // Preprocessing (spec A3: the long edge is reduced for OCR only; redaction stays at full resolution).
    downscaleAbove: 3000, // long edge in px: larger images are reduced for OCR...
    downscaleTo: 2500, // ...to about this
    upscaleBelow: 1000, // long edge in px: smaller images are enlarged for OCR...
    upscaleFactor: 2, // ...by this much
    // Extra readings. Documents are read again from enlarged (when the print is small), level-stretched and sharpened
    // copies, a locally contrast-equalised copy, and the words of all reads are joined: each fixes what another loses.
    // `fixedScaleUpTo`: pictures up to this long edge are always enlarged by 3 (within maxPixels) for the extra reads, whatever their print size.
    // `maxLongEdge`: pictures larger than this get the extra reads only when the first read found a page of text
    // (a scan), not for an everyday photo. `targetHeight`: the print is enlarged until its words are about this tall
    // (OCR pixels; Tesseract reads best near this). `maxScale` / `maxPixels`: how far, and how big a copy may get.
    // `budgetMs`: no further extra read is started once this much time has gone into the page.
    enhance: { maxLongEdge: 3000, fixedScaleUpTo: 1400, targetHeight: 38, maxScale: 6, maxPixels: 2800, budgetMs: 8000, scanMinWords: 60, scanDownscaleTo: 2500 },
    // A page whose text slopes (0.3 to 8 degrees) is also read from a copy turned level: the OCR copy only, never the output, and the word boxes are mapped back.
    deskew: true,
    // Print running sideways (a passport data page scanned on its side) is also read from a quarter-turned copy: only when the
    // ink's columns are this much peakier than its rows (upright pages measure up to about 1.05, sideways ones 1.3 and more),
    // and that reading is kept only when it holds this many confident words.
    sideways: { enabled: true, minScore: 1.15, minStrongWords: 8 },
    // A PDF page is OCRed too when its text layer is nearly empty or a large picture covers the page.
    pdfMinTextChars: 30,
    pdfLargeImageAreaRatio: 0.25,
    // A digital page is also OCRed when a placed picture (a pasted ID photo, a scanned insert) is at least
    // this share of the page, or this many pixels on both edges as rendered.
    pdfImageMinAreaRatio: 0.03,
    pdfImageMinEdgePx: 150,
    // Digital pages: what is left after erasing everything already readable (see core/load/uncovered.ts).
    // Sizes are raster pixels.
    pdfLeftover: { edge: 32, longRun: 64, cell: 12, minCellEdges: 4, minWidth: 24, minHeight: 8, pad: 12, upscale: 2 },
    pdfMaxImageRegions: 6, // more pictures than this: OCR the whole page instead of one region each
    // Scanned pages and placed pictures of PDFs up to this many pages are read several ways (enlarged, sharpened), like photos.
    pdfEnhanceMaxPages: 5,
    // Pictures sharper than the page raster are read from a render up to this many times larger (OCR only).
    regionMaxUpscale: 2.5, // more pictures than this: OCR the whole page instead of one region each
    disposeWhenHiddenMs: 30_000, // the OCR worker is released after the page has been hidden this long
    mergeIou: 0.5, // OCR words overlapping a text-layer word by more than this are dropped
  // Spec B4: extra OCR languages, downloaded only when the visitor picks them. `bytes` is the size of the
  // gzipped traineddata file we host (tests/unit/languages.test.ts checks these against the packages).
  // `locales` are the browser language subtags that suggest the language (see core/ocr/languages.ts).
  optionalLanguages: [
    { code: 'hin', name: 'Hindi', native: 'हिन्दी', bytes: 1_389_692, locales: ['hi'] },
    { code: 'tam', name: 'Tamil', native: 'தமிழ்', bytes: 1_446_167, locales: ['ta'] },
    { code: 'tel', name: 'Telugu', native: 'తెలుగు', bytes: 1_735_518, locales: ['te'] },
    { code: 'kan', name: 'Kannada', native: 'ಕನ್ನಡ', bytes: 1_914_250, locales: ['kn'] },
    { code: 'mal', name: 'Malayalam', native: 'മലയാളം', bytes: 2_794_667, locales: ['ml'] },
    { code: 'ben', name: 'Bengali', native: 'বাংলা', bytes: 1_373_429, locales: ['bn'] },
    { code: 'mar', name: 'Marathi', native: 'मराठी', bytes: 1_966_154, locales: ['mr'] },
    { code: 'guj', name: 'Gujarati', native: 'ગુજરાતી', bytes: 1_219_824, locales: ['gu'] },
    { code: 'pan', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', bytes: 1_396_216, locales: ['pa'] },
    { code: 'ori', name: 'Odia', native: 'ଓଡ଼ିଆ', bytes: 1_058_704, locales: ['or'] },
    { code: 'urd', name: 'Urdu', native: 'اردو', bytes: 1_023_740, locales: ['ur'] },
  ] as const,
  },

  // Vision-lite (spec B2, L1): QR codes and barcodes, faces, signatures.
  vision: {
    barcode: {
      // zxing-cpp format names (the wasm reader) and the matching BarcodeDetector names (the native API).
      zxingFormats: ['QRCode', 'MicroQRCode', 'RMQRCode', 'DataMatrix', 'PDF417', 'Aztec', 'Code128', 'Code39', 'Code93', 'ITF', 'Codabar', 'EAN13', 'EAN8', 'UPCA', 'UPCE'],
      nativeFormats: ['qr_code', 'data_matrix', 'pdf417', 'aztec', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'ean_13', 'ean_8', 'upc_a', 'upc_e'],
      // The native API is used only when it reads all of these.
      nativeRequired: ['qr_code', 'data_matrix', 'pdf417', 'aztec', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e'],
      paddingRatio: 0.08, // the mask is the code's corner points grown by this much of its longer side (quiet zone)
      fullMaxLongEdge: 2600, // the full-image pass reads at most this many pixels on the long edge
      tiles: { cols: 2, rows: 2, overlap: 0.25 }, // second pass when the full image finds nothing
      upscale: 2, // third pass: the page enlarged by this much (tiles of it when the whole is too big)
      maxUpscaledLongEdge: 3600,
      maxSymbols: 8,
    },
    // Faces, plates and small text in photos: onnxruntime-web (one thread, no proxy) in a Web Worker, models from
    // /vision/ (vendor/, see the README there for sources and licences). Loaded only when a page is searched.
    scene: {
      ort: { wasmPath: '/vision/ort/' },
      models: {
        face: '/vision/yunet.onnx',
        plate: '/vision/plate-detector.onnx',
        textDet: '/vision/ppocr-det.onnx',
        textRec: '/vision/ppocr-rec.onnx',
        textDict: '/vision/ppocr-dict.txt',
      },
      face: {
        // YuNet (face_detection_yunet, MIT) over the tile pyramid: windows of `tile` pixels at full size, half, quarter...
        tile: 640,
        overlap: 0.2,
        enlargeBelow: 900, // pictures smaller than this (long edge) are also searched at 2x
        minScore: 0.3,
        // Candidates are re-looked at canonical sizes (`verifySizes`); see decideFace() in scene/faceScan.ts.
        // Measured on the owner's photos: real faces 0.85-0.95, dim or turned ones 0.6-0.85, false alarms (cloth
        // patterns, painted lettering, wire tangles, floor spots) 0.4-0.78 and not found again at other sizes.
        rules: { candidateMin: 0.4, sure: 0.85, verifySizes: [64, 96, 128], mid: { minScore: 0.55, top2Mean: 0.65 }, low: { minScore: 0.4, minOfAll: 0.65 }, minSide: 12, minSideDoubtful: 24 },
        maxPhotoPixels: 40_000_000,
        // The mask is the face box grown by these shares of its size: sideways (each side), up (hair), down (chin).
        expand: { side: 0.125, up: 0.4, down: 0.15 },
        // On a recognised ID card or passport page the detector's box is tight (YuNet): the mask is larger, up to the photo frame.
        expandDocument: { side: 0.175, up: 0.5, down: 0.25 },
        // Photo frame search (vision/frame.ts): how far from the face mask, as a multiple of its size, a border may be.
        frame: { grow: { left: 1.3, right: 1.3, up: 0.8, down: 2 }, maxArea: 14, edgeStrength: 28, edgeShare: 0.6 },
      },
      plate: {
        // tinylens/license-plate-detector-small (D-FINE nano, Apache-2.0). Plates in everyday photos are 40-300 px, so a
        // big photo is searched from half size down.
        tile: 640,
        overlap: 0.2,
        minScore: 0.45,
        bigPhotoEdge: 2000, // above this long edge the search starts at half size
        padding: 0.12, // the mask is the plate box grown by this share on each side
      },
      text: {
        // PP-OCRv4 text detection (DBNet) and PP-OCRv3 English recognition (both Apache-2.0) for small text in scenes.
        tile: 960,
        overlap: 0.12,
        scale: 1,
        db: { threshold: 0.3, boxScore: 0.55, unclipRatio: 1.6, minSide: 3 },
        maxRegions: 150,
        minHeight: 6, // page pixels: smaller regions are not legible
        maxHeight: 400,
        skipCovered: 0.7, // a region mostly inside a confident word the page OCR already read is skipped
        numericLine: { minDigits: 9, minShare: 0.75 }, // a line of mostly digits on a sign is masked as a phone number
      },
    },
    signature: {
      maxHeightFactor: 3, // search up to this many label heights above or beside the label...
      maxWidthFactor: 4, // ...and this many label widths to its right
      workLongEdge: 1600, // the page is reduced to this for the ink search
      minInkShare: 0.012, // share of the region that must be ink for it to count as a signature
      minInkPixels: 60,
    },
    // Aadhaar cards print the name and address twice (regional script above/next to English). The regional
    // lines are found by their ink when OCR is English-only (vision/layout.ts).
    layout: { maxNameLines: 3, minInkRowShare: 0.015 },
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
    labelColour: '#f2f2f2', // text written on a mask
    labelMinPx: 6, // a mask too small for this gets no label
    labelMaxPx: 36,
    labelMaxLength: 30,
  },

  output: {
    format: 'same' as const, // image in -> same image type; PDF in -> flattened PDF
    jpegQuality: 0.92, // used when the original's quality cannot be read
    suffix: '-masked',
    randomName: true, // download as masked-<random>.<ext>: the original name can itself hold personal details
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
    vision: true, // L1: QR/barcode + faces (each also has its own switch in Settings)
    ner: 'auto' as AutoSetting, // L2: on when the device is capable
    nerMinDeviceMemoryGB: 4,
    geminiNano: 'auto' as AutoSetting, // L3a: used when Chrome reports it ready
    qwen: false, // L3b: opt-in, WebGPU
    // Hugging Face is contacted only after the user enables Qwen. Pin both before Phase 4 ships.
    qwenModel: { repo: 'TODO-set-in-phase-4', revision: 'TODO-pin-commit-sha', dtype: 'q4' },
  },

  // Label proximity rules (Phase 1). Distances are in multiples of the line height.
  detect: {
    // Contact details an issuing authority prints on every card it issues: never masked (digits only for phones).
    publicContacts: { phones: ['1947', '18003001947'], emails: ['help@uidai.gov.in'] },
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
    // "Mask on all pages" after pressing a word asks for a look first when the text is this short or this common.
    // "Keep last 4 visible" is offered for a number of at least this many digits.
    keepLast: 4,
    keepMinDigits: 8,
    // Masks it is offered on: number types, and boxes the user picked or drew ('custom'). Never dates.
    keepLastCategories: ['aadhaar', 'card', 'bankAccount', 'ssn', 'phone', 'custom'] as string[],
    pickCheckLetters: 3,
    pickCheckMatches: 15,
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
    { id: 'qr', label: 'QR codes & barcodes', defaultOn: true },
    { id: 'face', label: 'Face photos', defaultOn: true },
    { id: 'vehicle_plate', label: 'Vehicle number plates', defaultOn: true },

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
