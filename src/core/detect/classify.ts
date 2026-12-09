// Photo or document? Decides whether the scene search (small text on signs, number plates) is worth its
// time. Cheap signals only, after the normal OCR pass: how much of the picture is text, whether a card template or
// ID labels were recognised, how big the picture is, and what its pixels look like (a camera photo is colourful
// and busy; a scan or screenshot has a large plain ground). Pure; `pixelStats` reads a small thumbnail.
import type { Finding, Word } from './types';
import type { DocType } from './templates';

export type SceneKind = 'document' | 'photo' | 'mixed';

export interface PixelStats {
  /** Share of pixels near the most common grey level (a plain page ground). */
  background: number;
  /** Entropy of the quantised colours, 0..1. */
  colourEntropy: number;
  /** Share of pixels with a strong edge. */
  edgeDensity: number;
}

/** Statistics of RGBA pixels (a thumbnail of the picture, about 200 px on the long edge). */
export function pixelStats(rgba: Uint8ClampedArray, width: number, height: number): PixelStats {
  const n = width * height;
  const luma = new Uint8Array(n);
  const grey = new Uint32Array(32);
  const colours = new Uint32Array(512);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const l = (r * 77 + g * 150 + b * 29) >> 8;
    luma[i] = l;
    grey[l >> 3]++;
    colours[(r >> 5) * 64 + (g >> 5) * 8 + (b >> 5)]++;
  }
  let mode = 0;
  for (let k = 1; k < 32; k++) if (grey[k] > grey[mode]) mode = k;
  const background = (grey[mode] + (grey[mode - 1] ?? 0) + (grey[mode + 1] ?? 0)) / Math.max(1, n);
  let entropy = 0;
  for (const c of colours) {
    if (!c) continue;
    const p = c / n;
    entropy -= p * Math.log2(p);
  }
  let edges = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx = luma[y * width + x + 1] - luma[y * width + x - 1];
      const gy = luma[(y + 1) * width + x] - luma[(y - 1) * width + x];
      if (Math.abs(gx) + Math.abs(gy) > 60) edges++;
    }
  }
  return { background, colourEntropy: entropy / 9, edgeDensity: edges / Math.max(1, n) };
}

export interface ClassifyInput {
  width: number;
  height: number;
  words: Word[];
  findings: Finding[];
  docTypes: DocType[];
  stats: PixelStats;
}

export interface Classification {
  kind: SceneKind;
  /** The signals behind it (for tests and the diagnostics line). */
  signals: { megapixels: number; textCoverage: number; wordsPerMegapixel: number; docEvidence: number; photoScore: number };
}

const alnum = (t: string) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Share of the picture covered by words OCR read with some confidence. */
export function textCoverage(words: Word[], width: number, height: number): { coverage: number; count: number } {
  let area = 0;
  let count = 0;
  for (const w of words) {
    if ((w.conf ?? 100) < 50 || alnum(w.text) < 2) continue;
    area += w.bbox.w * w.bbox.h;
    count++;
  }
  return { coverage: area / Math.max(1, width * height), count };
}

export function classify(input: ClassifyInput): Classification {
  const { width, height, stats } = input;
  const megapixels = (width * height) / 1e6;
  const { coverage, count } = textCoverage(input.words, width, height);
  const wordsPerMegapixel = count / Math.max(0.05, megapixels);
  // A card template, or ID fields found by their labels, say "this is an ID document" outright.
  const docEvidence = input.docTypes.length * 3 + input.findings.filter((f) => f.source === 'template' || f.source === 'label').length;

  // Photo points: camera-sized, colourful, busy, little text, no plain ground.
  let photoScore = 0;
  if (megapixels >= 4) photoScore++;
  if (stats.colourEntropy >= 0.5) photoScore++;
  if (stats.background < 0.35) photoScore++;
  if (coverage < 0.02) photoScore++;
  if (wordsPerMegapixel < 25) photoScore++;

  const signals = { megapixels, textCoverage: coverage, wordsPerMegapixel, docEvidence, photoScore };
  let kind: SceneKind;
  if (docEvidence >= 3 && megapixels < 4) kind = 'document';
  else if (docEvidence >= 3) kind = coverage >= 0.04 ? 'document' : 'mixed'; // an ID photographed on a table, or a card in a scene
  else if (coverage >= 0.08) kind = 'document';
  else if (megapixels < 1.5) kind = photoScore >= 4 ? 'mixed' : 'document'; // small pictures are cards and screenshots
  else if (photoScore >= 4) kind = 'photo';
  else if (photoScore >= 3 || (docEvidence > 0 && photoScore >= 2)) kind = 'mixed';
  else kind = 'document';
  return { kind, signals };
}

/** Does this kind get the scene search (small text, plates)? */
export const wantsScene = (kind: SceneKind): boolean => kind !== 'document';
