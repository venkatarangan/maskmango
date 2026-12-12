// Labels written on top of masks ("[NAME]"), so that whoever reads the file, a person or an AI, knows what was there.
// They are drawn into the pixels after the masks; nothing about the hidden value goes into them.
import { config } from '../../config';
import type { IntRect } from './index';

export interface Label {
  rect: IntRect;
  text: string;
}

const DEFAULTS: Record<string, string> = {
  name: 'NAME',
  phone: 'PHONE',
  email: 'EMAIL',
  address: 'ADDRESS',
  dob: 'DATE OF BIRTH',
  aadhaar: 'AADHAAR',
  pan: 'PAN',
  passport: 'PASSPORT',
  ssn: 'SSN',
  voterId: 'VOTER ID',
  drivingLicence: 'LICENCE',
  gstin: 'GSTIN',
  ifsc: 'IFSC',
  bankAccount: 'BANK ACCOUNT',
  card: 'CARD',
  qr: 'QR CODE',
  face: 'FACE',
  vehicle_plate: 'NUMBER PLATE',
};

export const defaultLabel = (category: string): string => `[${DEFAULTS[category] ?? 'HIDDEN'}]`;

interface TextContext {
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
}

/** Draws each label centred on its rect, shrunk to fit; `k` scales page pixels to canvas pixels. A rect too small for readable print gets none. */
export function drawLabels(ctx: TextContext, labels: Label[], k = 1): void {
  const { labelMinPx, labelMaxPx, labelColour } = config.redaction;
  for (const { rect, text } of labels) {
    ctx.font = '600 100px sans-serif';
    const perPx = ctx.measureText(text).width / 100;
    if (!perPx) continue;
    const px = Math.min(labelMaxPx, rect.h * 0.7, (rect.w * 0.92) / perPx);
    if (px < labelMinPx) continue;
    ctx.font = `600 ${(px * k).toFixed(2)}px sans-serif`;
    ctx.fillStyle = labelColour;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, (rect.x + rect.w / 2) * k, (rect.y + rect.h / 2) * k);
  }
}

const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Is this word, read back from the output, just one of our own labels? (A bracket is often read as I, l or 1.) */
export function isOwnLabel(word: { text: string; bbox: { x: number; y: number; w: number; h: number } }, labels: Label[]): boolean {
  const t = bare(word.text);
  const x = word.bbox.x + word.bbox.w / 2;
  const y = word.bbox.y + word.bbox.h / 2;
  return labels.some(({ rect, text }) => {
    if (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h) return false;
    const label = bare(text);
    return [t, t.replace(/^[il1j]/, ''), t.replace(/[il1j]$/, ''), t.replace(/^[il1j]|[il1j]$/g, '')].some((v) => label.includes(v));
  });
}
