// Reading a straightened text line with PP-OCR's recogniser (PP-OCRv3 English, Apache-2.0) on onnxruntime-web:
// input preparation, CTC greedy decoding with the position of every character, and splitting into words with
// boxes. Tesseract stays the page reader; this one is for the small, blurred, odd-fonted lines on signs, where
// it reads digits far better.
import type { BBox } from '../types';
import type { Model, Pixels, TensorData } from './raster';

export const REC_HEIGHT = 48;

/** The dictionary file's lines as the class table: index 0 is the CTC blank, the last class is the space. */
export function recDictionary(fileText: string): string[] {
  return ['', ...fileText.split(/\r?\n/).filter((l) => l.length > 0), ' '];
}

/** Planar BGR, (x/255 - 0.5) / 0.5, the line scaled to REC_HEIGHT tall (width a multiple of 4, at least 16). */
export function recInput(px: Pixels): TensorData {
  const w = Math.max(16, Math.min(3000, Math.round((px.width * REC_HEIGHT) / px.height / 4) * 4));
  const h = REC_HEIGHT;
  const plane = w * h;
  const data = new Float32Array(3 * plane);
  const sx = px.width / w;
  const sy = px.height / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(px.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(px.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(px.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(px.width - 1, x0 + 1);
      const tx = fx - x0;
      const at = (xx: number, yy: number, c: number) => px.data[(yy * px.width + xx) * 4 + c];
      const lerp = (c: number) => (at(x0, y0, c) * (1 - tx) + at(x1, y0, c) * tx) * (1 - ty) + (at(x0, y1, c) * (1 - tx) + at(x1, y1, c) * tx) * ty;
      const d = y * w + x;
      data[d] = (lerp(2) / 255 - 0.5) / 0.5; // B
      data[plane + d] = (lerp(1) / 255 - 0.5) / 0.5; // G
      data[2 * plane + d] = (lerp(0) / 255 - 0.5) / 0.5; // R
    }
  }
  return { data, dims: [1, 3, h, w] };
}

export interface RecChar {
  ch: string;
  /** Probability of this class at its strongest time step. */
  conf: number;
  /** The time steps (of `steps`) this character spans. */
  from: number;
  to: number;
}

export interface RecLine {
  text: string;
  chars: RecChar[];
  /** Number of time steps of the output (the line's width is divided among them). */
  steps: number;
  /** Mean character probability (0 when nothing was read). */
  conf: number;
}

/** CTC greedy decoding of a (1, T, C) probability tensor. */
export function ctcDecode(out: TensorData, dict: string[]): RecLine {
  const T = out.dims[1];
  const C = out.dims[2];
  const chars: RecChar[] = [];
  let prev = 0;
  let open: RecChar | null = null;
  for (let t = 0; t < T; t++) {
    let best = 0;
    let bv = -1;
    for (let c = 0; c < C; c++) {
      const v = out.data[t * C + c];
      if (v > bv) {
        bv = v;
        best = c;
      }
    }
    if (best !== 0 && best === prev && open) {
      open.to = t;
      open.conf = Math.max(open.conf, bv);
    } else if (best !== 0) {
      open = { ch: dict[best] ?? '', conf: bv, from: t, to: t };
      chars.push(open);
    } else open = null;
    prev = best;
  }
  const text = chars.map((c) => c.ch).join('');
  const conf = chars.length ? chars.reduce((a, c) => a + c.conf, 0) / chars.length : 0;
  return { text, chars, steps: T, conf };
}

export async function recogniseLine(model: Model, dict: string[], px: Pixels): Promise<RecLine> {
  const out = await model.run({ x: recInput(px) });
  return ctcDecode(Object.values(out)[0], dict);
}

export interface RecWord {
  text: string;
  conf: number;
  /** In the straightened picture's pixels (`width` x `height`). */
  box: BBox;
}

/** Words of a decoded line with boxes in a picture `width` x `height`; spaces split words, a character's slot is its span of time steps. */
export function lineWords(line: RecLine, width: number, height: number): RecWord[] {
  const out: RecWord[] = [];
  const step = width / Math.max(1, line.steps);
  let cur: RecChar[] = [];
  const flush = () => {
    if (!cur.length) return;
    const x0 = cur[0].from * step;
    // A character's last time step is followed by blank steps; give it about one step more.
    const x1 = Math.min(width, (cur[cur.length - 1].to + 1.5) * step);
    out.push({ text: cur.map((c) => c.ch).join(''), conf: cur.reduce((a, c) => a + c.conf, 0) / cur.length, box: { x: Math.max(0, x0 - step), y: 0, w: Math.max(1, x1 - x0 + step), h: height } });
    cur = [];
  };
  for (const c of line.chars) {
    if (c.ch === ' ') flush();
    else cur.push(c);
  }
  flush();
  return out;
}

/** Number of ASCII digits in a string. */
export const digitCount = (s: string) => (s.match(/\d/g) ?? []).length;

/** Which of two readings of the same line is better: more characters read with confidence. */
export const readingScore = (l: RecLine) => l.chars.reduce((a, c) => a + c.conf, 0);
