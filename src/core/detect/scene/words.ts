// Scene words (small text read off signs and plates) joined to the page's OCR words, and the rule for lines of
// digits on a sign.
import { config } from '../../../config';
import type { BBox, Finding, Word } from '../types';
import type { SceneWord } from './engine';

/** The scene words as page words: ids continue after `existing`, each scene line gets its own line number. */
export function addSceneWords(existing: Word[], scene: SceneWord[]): { words: Word[] } {
  const firstId = existing.reduce((m, w) => Math.max(m, w.id + 1), 0);
  const firstLine = existing.reduce((m, w) => Math.max(m, w.line + 1), 0);
  const lineOf = new Map<number, number>();
  const words: Word[] = scene
    .filter((w) => w.text.trim() && w.bbox.w > 0 && w.bbox.h > 0)
    .map((w, i) => {
      if (!lineOf.has(w.line)) lineOf.set(w.line, firstLine + lineOf.size);
      return { id: firstId + i, text: w.text, bbox: w.bbox, line: lineOf.get(w.line)!, conf: w.conf, ...(w.lineBox ? { lineBox: w.lineBox } : {}) };
    });
  return { words };
}

const union = (boxes: BBox[]): BBox => {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/**
 * A sign line made mostly of digits (nine or more) is a phone number whose digits the recogniser could not all
 * read: blurred, slanted and sparkling signs are read with a few wrong digits, which a phone validator rejects,
 * and the first or last digits are often missed altogether. So the whole line is masked: the detected line, and
 * the words grown by a character and a half at each end. Business signs rarely carry other long numbers.
 * `handled` are the ids of words a rule has already masked.
 */
export function numericLineFindings(sceneWords: Word[], rule = config.vision.scene.text.numericLine, handled: ReadonlySet<number> = new Set()): Finding[] {
  const byLine = new Map<number, Word[]>();
  for (const w of sceneWords) byLine.set(w.line, [...(byLine.get(w.line) ?? []), w]);
  const out: Finding[] = [];
  for (const words of byLine.values()) {
    const text = words.map((w) => w.text).join('');
    const digits = (text.match(/\d/g) ?? []).length;
    const others = (text.match(/[A-Za-z]/g) ?? []).length;
    // A line whose digits a phone rule already found needs no second mask.
    if (words.filter((w) => /\d/.test(w.text)).every((w) => handled.has(w.id))) continue;
    if (digits >= rule.minDigits && digits / (digits + others) >= rule.minShare) {
      const span = union(words.map((w) => w.bbox));
      const char = span.w / Math.max(1, text.length);
      const grown = { x: span.x - char * 1.5, y: span.y, w: span.w + char * 3, h: span.h };
      const box = union([grown, ...words.flatMap((w) => (w.lineBox ? [w.lineBox] : []))]);
      out.push({ category: 'phone', bbox: box, source: 'vision', confidence: 0.5 });
    }
  }
  return out;
}
