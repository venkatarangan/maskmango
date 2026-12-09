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
import { aadhaarBackAddressBlocks, aadhaarFrontNameLines } from './layout';
import { clearBoxes, signatureBox } from './ink';
import { pageInk } from './page';
import { config } from '../../../config';
import type { SceneSession } from '../scene/client';
import { faceMask } from './faces';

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
  const wantLayout = (aadhaarFront && enabled('name')) || (aadhaarBack && enabled('address'));

  if (enabled('qr') || wantLayout) {
    try {
      const { detectBarcodes } = await import('./barcode');
      qrBoxes = (await detectBarcodes(page, { signal, noUpscale: input.quick })).boxes;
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
      faceBoxes = faces.map((f) => faceMask(page, f.box));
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
        const layoutInput = { words, page: size, ink, existing: found, enabled };
        if (aadhaarFront) out.push(...aadhaarFrontNameLines(layoutInput));
        if (aadhaarBack) out.push(...aadhaarBackAddressBlocks(layoutInput));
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

