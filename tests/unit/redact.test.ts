import { describe, expect, it } from 'vitest';
import { padBox, padBoxAvoiding, parseHex, redactImageData, boxesForFindings, type IntRect, type RandomFill } from '../../src/core/redact';
import { config } from '../../src/config';
import type { Word } from '../../src/core/detect/types';

function makeImage(width: number, height: number, value = 230) {
  const data = new Uint8ClampedArray(width * height * 4).fill(value);
  return { data, width, height };
}
const px = (img: ReturnType<typeof makeImage>, x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
// Deterministic "random": a repeating ramp that covers every byte value.
const ramp: RandomFill = (buf) => buf.forEach((_, i) => (buf[i] = (i * 37) & 255));

describe('redactImageData', () => {
  const fill = parseHex('#1c1c1c');
  const amp = config.redaction.noiseAmplitude.medium;
  const rect: IntRect = { x: 10, y: 5, w: 40, h: 20 };

  it('turns every pixel in the box dark and noisy, and leaves the rest alone', () => {
    const img = makeImage(100, 50);
    const before = new Uint8ClampedArray(img.data);
    redactImageData(img, [rect], fill, amp, ramp);
    const values = new Set<number>();
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const inside = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
        const p = (y * img.width + x) * 4;
        if (inside) {
          expect(img.data[p]).toBeGreaterThanOrEqual(28 - amp);
          expect(img.data[p]).toBeLessThanOrEqual(28 + amp);
          expect(img.data[p]).toBeLessThan(80); // dark-ish
          expect(img.data[p + 3]).toBe(255);
          expect(img.data[p + 1]).toBe(img.data[p]); // grey noise: same on every channel
          values.add(img.data[p]);
        } else {
          expect([...img.data.slice(p, p + 4)]).toEqual([...before.slice(p, p + 4)]);
        }
      }
    }
    expect(values.size).toBeGreaterThan(20); // noisy, not flat
  });

  it('uses real randomness by default (two runs differ)', () => {
    const a = makeImage(60, 30);
    const b = makeImage(60, 30);
    redactImageData(a, [{ x: 0, y: 0, w: 60, h: 30 }], fill, amp);
    redactImageData(b, [{ x: 0, y: 0, w: 60, h: 30 }], fill, amp);
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(false);
    expect(Math.max(...a.data.filter((_, i) => i % 4 === 0))).toBeLessThan(28 + amp + 1);
  });

  it('noise level scales the spread; zero noise gives a flat fill', () => {
    const spread = (amplitude: number) => {
      const img = makeImage(50, 50);
      redactImageData(img, [{ x: 0, y: 0, w: 50, h: 50 }], fill, amplitude, ramp);
      const reds = img.data.filter((_, i) => i % 4 === 0);
      return Math.max(...reds) - Math.min(...reds);
    };
    expect(spread(0)).toBe(0);
    expect(spread(config.redaction.noiseAmplitude.low)).toBeLessThan(spread(config.redaction.noiseAmplitude.high));
  });

  it('with black fill the noise stays within 0..255 (clamped) and the box is never light', () => {
    const img = makeImage(40, 40, 255);
    redactImageData(img, [{ x: 0, y: 0, w: 40, h: 40 }], [0, 0, 0], 40, ramp);
    expect(Math.max(...img.data.filter((_, i) => i % 4 === 0))).toBeLessThanOrEqual(40);
  });

  it('clips boxes that run past the image edges', () => {
    const img = makeImage(20, 20);
    expect(() => redactImageData(img, [{ x: -5, y: -5, w: 50, h: 50 }, { x: 100, y: 100, w: 5, h: 5 }], fill, amp, ramp)).not.toThrow();
    expect(px(img, 0, 0)[0]).toBeLessThan(80);
    expect(px(img, 19, 19)[0]).toBeLessThan(80);
  });
});

describe('padBox', () => {
  const style = { paddingRatio: 0.15, minPaddingPx: 3 };
  const bounds = { width: 500, height: 300 };
  it('adds 15% of the box height, rounded outwards', () => {
    expect(padBox({ x: 100, y: 100, w: 200, h: 40 }, style, bounds)).toEqual({ x: 94, y: 94, w: 212, h: 52 });
  });
  it('never pads by less than 3 px', () => {
    expect(padBox({ x: 100, y: 100, w: 50, h: 10 }, style, bounds)).toEqual({ x: 97, y: 97, w: 56, h: 16 });
  });
  it('stays inside the page', () => {
    expect(padBox({ x: 1, y: 1, w: 600, h: 400 }, style, bounds)).toEqual({ x: 0, y: 0, w: 500, h: 300 });
  });
});

describe('parseHex', () => {
  it('reads #rrggbb and falls back to the default grey', () => {
    expect(parseHex('#000000')).toEqual([0, 0, 0]);
    expect(parseHex('#1c1c1c')).toEqual([28, 28, 28]);
    expect(parseHex('nonsense')).toEqual([28, 28, 28]);
  });
});

describe('boxesForFindings', () => {
  const words: Word[] = [
    { id: 1, text: 'a', bbox: { x: 0, y: 0, w: 10, h: 10 }, line: 0 },
    { id: 2, text: 'b', bbox: { x: 20, y: 0, w: 10, h: 10 }, line: 0 },
  ];
  it('skips categories that are switched off', () => {
    const findings = [{ category: 'pan' as const, wordIds: [1], source: 'rule' as const, confidence: 1 }, { category: 'email' as const, wordIds: [2], source: 'rule' as const, confidence: 1 }];
    expect(boxesForFindings(findings, words, (c) => c === 'pan')).toEqual([words[0].bbox]);
    expect(boxesForFindings(findings, words)).toHaveLength(2);
  });
});

describe('padBoxAvoiding (the margin stops at neighbouring printing)', () => {
  const style = { paddingRatio: 0.15, minPaddingPx: 3 };
  const page = { width: 400, height: 200 };
  const box = { x: 100, y: 60, w: 100, h: 14 };
  it('is padBox when nothing is near', () => {
    expect(padBoxAvoiding(box, style, page, [])).toEqual(padBox(box, style, page));
  });
  it('does not cover a label just above the value', () => {
    const label = { x: 100, y: 50, w: 60, h: 10 };
    const r = padBoxAvoiding(box, style, page, [label]);
    expect(r.y).toBe(59);
    expect(r.y + r.h).toBe(padBox(box, style, page).y + padBox(box, style, page).h);
  });
  it('does not cover the word before it on the line', () => {
    const before = { x: 62, y: 60, w: 38, h: 14 };
    expect(padBoxAvoiding(box, style, page, [before]).x).toBe(99);
  });
  it('leaves the margin below and to the right alone', () => {
    const below = { x: 100, y: 77, w: 100, h: 10 };
    expect(padBoxAvoiding(box, style, page, [below])).toEqual(padBox(box, style, page));
  });
  it('never takes away from the box itself', () => {
    const r = padBoxAvoiding(box, style, page, [{ x: 100, y: 70, w: 100, h: 10 }]);
    expect(r.y + r.h).toBeGreaterThanOrEqual(box.y + box.h);
  });
});
