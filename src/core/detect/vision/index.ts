// Vision-lite detection for one page (spec B2, L1): QR codes and barcodes, faces, signatures, and the
// position-based masks for bilingual Indian cards. Each step is optional (its category switch), lazy
// (the readers and the face model load the first time they are needed) and independent: one failing
// (no WebAssembly, a missing file, offline on first use) never stops the others or the text findings.
import type { CategoryId } from '../../../config';
import type { AnyCanvas } from '../../canvas';
import { buildLabelIndex } from '../labels/engine';
import { buildLines } from '../text';
import { findingBoxes } from '../boxes';
import type { BBox, Finding, Word } from '../types';
import type { DocType } from '../templates';
import { aadhaarBackAddressBlocks, aadhaarFrontNameLines, colourBannerBottom, panDateLine, panPhotoBox } from './layout';
import { clearBoxes, signatureBox, type Ink } from './ink';
import { cropRegion, pageInk } from './page';
import { context2d, releaseCanvas } from '../../canvas';
import { config } from '../../../config';
import type { SceneSession } from '../scene/client';
import { faceMask } from './faces';
import { snapToInk } from './snap';
import { containment } from './geometry';

export interface VisionInput {
  page: AnyCanvas;
  words: Word[];
  /** Findings from the text detectors for this page. */
  findings: Finding[];
  docTypes: DocType[];
  enabled: (category: string) => boolean;
  signal?: AbortSignal;
  /** Long documents: skip the slower tile passes (scanned PDFs). */
  quick?: boolean;
  /** The scene engine over this page (faces, plates); null when it could not be opened. */
  scene: SceneSession | null;
}

export interface VisionResult {
  findings: Finding[];
  /** What was not run or failed, for a note to the person ("Face detection is not available in this browser"). */
  problems: ('qr' | 'face' | 'plate')[];
}

const asFindings = (category: CategoryId, boxes: BBox[], confidence: number): Finding[] => boxes.map((bbox) => ({ category, bbox, source: 'vision', confidence }));

export async function detectVision(input: VisionInput): Promise<VisionResult> {
  const { page, words, enabled, signal } = input;
  const out: Finding[] = [];
  const problems: VisionResult['problems'] = [];
  const nothing = !(['qr', 'face', 'vehicle_plate', 'signature'] as const).some(enabled) && !input.docTypes.some((d) => d.startsWith('aadhaar'));
  if (!config.layers.vision || nothing) return { findings: out, problems };

  const found: { category: string; boxes: BBox[] }[] = input.findings.map((f) => ({ category: f.category, boxes: findingBoxes(f, words) }));
  let qrBoxes: BBox[] = [];
  let faceBoxes: BBox[] = [];

  // The bilingual-card steps below look for ink that is not text, so a QR code or a photo must be known
  // about (and kept out of their way) even when the person switched those categories off: they are then
  // searched for, but not reported.
  const aadhaarFront = input.docTypes.includes('aadhaar-front');
  const aadhaarBack = input.docTypes.includes('aadhaar-back');
  const pan = input.docTypes.includes('pan');
  const wantLayout = (aadhaarFront && enabled('name')) || (aadhaarBack && enabled('address')) || (pan && (enabled('dob') || enabled('face')));

  if (enabled('qr') || wantLayout) {
    try {
      const { detectBarcodes } = await import('./barcode');
      // a code is expected on an Aadhaar or PAN card (not a passport: its barcode is a 1D strip found without the square-patch search)
      const expectCode = input.docTypes.some((d) => d.startsWith('aadhaar') || d === 'pan');
      const codes = await detectBarcodes(page, { signal, noUpscale: input.quick, expectCode, idPage: input.docTypes.length > 0 });
      // A code found by its look alone (not decoded) that holds words read clearly is printing: a header, an address block.
      const located = codes.located ?? [];
      const lookOnly = (b: BBox) => located.some((l) => containment(l, b) > 0.5 && containment(b, l) > 0.5);
      qrBoxes = codes.boxes.filter((b) => !lookOnly(b) || !holdsText(b, input.words));
      // The front of an Aadhaar card prints its code low down, never in the header strip at the top: a code found
      // there by look alone (not decoded) is the emblem or the logo.
      if (aadhaarFront) qrBoxes = qrBoxes.filter((b) => !lookOnly(b) || b.y + b.h / 2 > page.height * 0.25);
      if (enabled('qr')) out.push(...asFindings('qr', qrBoxes, 0.9));
      found.push({ category: 'qr', boxes: qrBoxes });
    } catch (err) {
      if (enabled('qr')) problems.push('qr');
      console.warn('QR/barcode detection failed', err instanceof Error ? err.message : '');
    }
  }
  if (signal?.aborted) return { findings: out, problems };

  if (enabled('face') || (wantLayout && aadhaarFront)) {
    try {
      if (!input.scene) throw new Error('no scene engine');
      const faces = await input.scene.faces();
      // the margin around a photo on a card stops under the coloured header band printed above it
      const bandBottom = aadhaarFront ? banner(page) : undefined;
      faceBoxes = faces.map((f) => {
        const mask = faceMask(page, f.box, input.docTypes.length > 0);
        if (bandBottom === undefined || f.box.y < bandBottom || mask.y >= bandBottom) return mask;
        return { x: mask.x, y: bandBottom, w: mask.w, h: mask.y + mask.h - bandBottom };
      });
      if (enabled('face')) out.push(...asFindings('face', faceBoxes, 0.8));
      found.push({ category: 'face', boxes: faceBoxes });
    } catch (err) {
      if (signal?.aborted) return { findings: out, problems };
      if (enabled('face')) problems.push('face');
      console.warn('Face detection failed', err instanceof Error ? err.message : '');
    }
  }
  if (signal?.aborted) return { findings: out, problems };

  if (enabled('vehicle_plate') && input.scene) {
    try {
      out.push(...asFindings('vehicle_plate', await input.scene.plates(), 0.8));
    } catch (err) {
      if (signal?.aborted) return { findings: out, problems };
      problems.push('plate');
      console.warn('Number plate detection failed', err instanceof Error ? err.message : '');
    }
  }
  if (signal?.aborted) return { findings: out, problems };

  // Ink-based steps: signature, and the regional lines of bilingual cards.
  const idx = enabled('signature') ? buildLabelIndex(buildLines(words)) : null;
  const signatureLabels = idx ? idx.labels.flat().filter((o) => o.def.hint === 'signature') : [];
  if (wantLayout || signatureLabels.length) {
    try {
      const raw = pageInk(page);
      const size = { width: page.width, height: page.height };
      // Words OCR read with confidence are cleared from the ink map; garbled low-confidence ones (script it
      // cannot read, handwriting) stay, because they are what these steps look for.
      const confident = words.filter((w) => (w.conf ?? 100) >= 80 && /[A-Za-z]{2,}|\d{2,}/.test(w.text)).map((w) => w.bbox);
      if (wantLayout) {
        const ink = clearBoxes(raw, [...confident, ...qrBoxes, ...faceBoxes], 1);
        const layoutInput = { words, page: size, ink, existing: found, enabled, bannerBottom: aadhaarFront ? banner(page) : undefined };
        if (aadhaarFront) out.push(...aadhaarFrontNameLines(layoutInput));
        if (aadhaarBack) out.push(...aadhaarBackAddressBlocks(layoutInput));
        if (pan) out.push(...panDateLine(layoutInput));
        // the photo the face model could not find (an old, faded picture): where PAN cards print it
        if (pan && enabled('face') && !faceBoxes.length && input.scene) out.push(...panPhotoBox(layoutInput));
      }
      if (signatureLabels.length) {
        const ink = clearBoxes(raw, [...confident, ...qrBoxes, ...faceBoxes], 1);
        for (const label of signatureLabels) {
          const box = signatureBox(ink, label.bbox, size, config.vision.signature);
          if (box) out.push(...asFindings('signature', [box], 0.5));
        }
      }
    } catch (err) {
      console.warn('Ink analysis failed', err instanceof Error ? err.message : '');
    }
  }
  return { findings: out, problems };
}


/** Bottom of the colour banner at the top of the page, in page pixels (looked for on a reduced copy). */
function banner(page: AnyCanvas): number | undefined {
  const k = Math.min(1, 400 / Math.max(page.width, page.height));
  const crop = cropRegion(page, { x: 0, y: 0, w: page.width, h: page.height, scale: k });
  try {
    const img = context2d(crop, { willReadFrequently: true }).getImageData(0, 0, crop.width, crop.height);
    const y = colourBannerBottom(img.data, img.width, img.height);
    return y === null ? undefined : y / k;
  } finally {
    releaseCanvas(crop);
  }
}

/** Categories whose boxes are one line of printing each (an address block is left alone). */
const SNAPPED = new Set<string>(['name', 'dob', 'aadhaar', 'pan', 'passport', 'phone', 'sex']);

/** Two or more words read clearly (three letters or digits, confident or from a text layer) with their centre in the box. */
export function holdsText(box: BBox, words: Word[]): boolean {
  let n = 0;
  for (const w of words) {
    if ((w.conf ?? 100) < 60 || !/[\p{L}\p{N}]{3,}/u.test(w.text)) continue;
    const cx = w.bbox.x + w.bbox.w / 2;
    const cy = w.bbox.y + w.bbox.h / 2;
    if (cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h && ++n >= 2) return true;
  }
  return false;
}

/**
 * On a recognised card the box of each text finding is cut down to its ink (snap.ts): OCR boxes on small soft pictures
 * can be several times taller than the printing and would hide what must stay visible. Other findings are unchanged.
 */
export function snapFindings(page: AnyCanvas, findings: Finding[], words: Word[]): Finding[] {
  try {
    return snapFindingsToInk(pageInk(page), findings, words);
  } catch (err) {
    console.warn('Ink snapping failed', err instanceof Error ? err.message : '');
    return findings;
  }
}

/** snapFindings over a given ink map. */
export function snapFindingsToInk(ink: Ink, findings: Finding[], words: Word[]): Finding[] {
  const sideways = new Set(words.filter((w) => w.sideways).map((w) => w.id));
  return findings.map((f) => {
    if (!SNAPPED.has(f.category) || !f.wordIds?.length || f.bbox) return f;
    // snapping cuts a line box to the ink of its rows: print running down the page has columns, not rows
    if (f.wordIds.some((id) => sideways.has(id))) return f;
    const boxes = findingBoxes(f, words);
    const snapped = boxes.map((b) => snapToInk(b, ink));
    return snapped.some((b, i) => b !== boxes[i]) ? { ...f, snapped } : f;
  });
}
