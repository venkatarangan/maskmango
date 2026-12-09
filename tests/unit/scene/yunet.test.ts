import { describe, expect, it } from 'vitest';
import { config } from '../../../src/config';
import { decideFace, mergeFaces, type PageFace } from '../../../src/core/detect/scene/faceScan';
import { decodeYuNet, landmarkProblem, padTo32, yunetInput, type YuNetFace } from '../../../src/core/detect/scene/yunet';

const f = (cx: number, cy: number, w: number, score: number, level = 0): PageFace => ({
  box: { x: cx - w / 2, y: cy - w / 2, w, h: w },
  score,
  level,
  landmarks: [
    { x: cx - w * 0.2, y: cy - w * 0.1 },
    { x: cx + w * 0.2, y: cy - w * 0.1 },
    { x: cx, y: cy + w * 0.05 },
    { x: cx - w * 0.15, y: cy + w * 0.25 },
    { x: cx + w * 0.15, y: cy + w * 0.25 },
  ],
});

describe('YuNet input', () => {
  it('pads to a multiple of 32 with grey and writes planar BGR', () => {
    expect(padTo32(33)).toBe(64);
    expect(padTo32(64)).toBe(64);
    const rgba = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]);
    const t = yunetInput({ data: rgba, width: 2, height: 1 });
    expect(t.dims).toEqual([1, 3, 32, 32]);
    const plane = 32 * 32;
    expect([t.data[0], t.data[plane], t.data[2 * plane]]).toEqual([30, 20, 10]); // B, G, R of the first pixel
    expect([t.data[1], t.data[plane + 1], t.data[2 * plane + 1]]).toEqual([60, 50, 40]);
    expect(t.data[2]).toBe(114);
    expect(t.data[plane + 40 * 0 + 32]).toBe(114);
  });
});

describe('YuNet decoding', () => {
  // A 64 x 64 input: stride 8 has 8 x 8 cells, 16 has 4 x 4, 32 has 2 x 2.
  const outputs = (fill: (s: number, i: number, o: Record<string, Float32Array>) => void) => {
    const out: Record<string, { data: Float32Array; dims: number[] }> = {};
    for (const s of [8, 16, 32]) {
      const n = (64 / s) ** 2;
      const t = { cls: new Float32Array(n), obj: new Float32Array(n), bbox: new Float32Array(n * 4), kps: new Float32Array(n * 10) };
      fill(s, n, t);
      for (const k of ['cls', 'obj', 'bbox', 'kps'] as const) out[`${k}_${s}`] = { data: t[k], dims: [1, n, k === 'bbox' ? 4 : k === 'kps' ? 10 : 1] };
    }
    return out;
  };

  it('reads the box and landmarks of a cell relative to its position and stride', () => {
    const out = outputs((s, _n, t) => {
      if (s !== 16) return;
      const i = 1 * 4 + 2; // row 1, column 2
      t.cls[i] = 0.81;
      t.obj[i] = 0.81;
      t.bbox.set([0.5, 0.25, Math.log(2), Math.log(3)], i * 4);
      t.kps.set([-0.5, -0.5, 0.5, -0.5, 0, 0, -0.5, 0.5, 0.5, 0.5], i * 10);
    });
    const faces = decodeYuNet(out, 64, 64, 0.3);
    expect(faces).toHaveLength(1);
    const [face] = faces;
    expect(face.score).toBeCloseTo(0.81);
    // centre = (col + 0.5) * 16 = 40, (row + 0.25) * 16 = 20; size = 2 * 16, 3 * 16
    expect(face.box.w).toBeCloseTo(32);
    expect(face.box.h).toBeCloseTo(48);
    expect(face.box.x + face.box.w / 2).toBeCloseTo(40);
    expect(face.box.y + face.box.h / 2).toBeCloseTo(20);
    expect(face.landmarks[0]).toEqual({ x: (2 - 0.5) * 16, y: (1 - 0.5) * 16 });
    expect(face.landmarks[4]).toEqual({ x: (2 + 0.5) * 16, y: (1 + 0.5) * 16 });
  });

  it('scores as the geometric mean of class and objectness, and drops what is below the threshold', () => {
    const out = outputs((s, _n, t) => {
      if (s !== 8) return;
      t.cls[0] = 0.9;
      t.obj[0] = 0.4; // sqrt(0.36) = 0.6
      t.cls[1] = 0.2;
      t.obj[1] = 0.2;
    });
    const faces = decodeYuNet(out, 64, 64, 0.3);
    expect(faces.map((x) => Math.round(x.score * 100) / 100)).toEqual([0.6]);
  });

  it('clamps out-of-range activations and refuses outputs it does not know', () => {
    const out = outputs((s, _n, t) => {
      if (s !== 32) return;
      t.cls[0] = 7;
      t.obj[0] = 2;
    });
    expect(decodeYuNet(out, 64, 64, 0.3)[0].score).toBe(1);
    delete (out as Record<string, unknown>).kps_8;
    expect(() => decodeYuNet(out, 64, 64, 0.3)).toThrow(/Unexpected/);
  });
});

describe('landmark sanity', () => {
  const face = (lm: [number, number][], w = 100): YuNetFace => ({
    box: { x: 0, y: 0, w, h: w },
    score: 0.9,
    landmarks: lm.map(([x, y]) => ({ x, y })) as YuNetFace['landmarks'],
  });
  const frontal: [number, number][] = [[30, 40], [70, 40], [50, 58], [36, 76], [64, 76]];

  it('accepts a frontal face, a tilted one and an upside-down one', () => {
    expect(landmarkProblem(face(frontal))).toBeNull();
    const rot = (a: number) => frontal.map(([x, y]) => [50 + (x - 50) * Math.cos(a) - (y - 50) * Math.sin(a), 50 + (x - 50) * Math.sin(a) + (y - 50) * Math.cos(a)] as [number, number]);
    expect(landmarkProblem(face(rot(0.4)))).toBeNull();
    expect(landmarkProblem(face(rot(Math.PI)))).toBeNull();
  });
  it('rejects all five points on one spot', () => {
    expect(landmarkProblem(face([[5, 5], [5, 5], [5, 5], [5, 5], [5, 5]]))).toBe('degenerate');
  });
  it('rejects a mouth far too close to or far from the eyes', () => {
    expect(landmarkProblem(face([[30, 40], [70, 40], [50, 42], [36, 44], [64, 44]]))).toBe('proportions');
    expect(landmarkProblem(face([[45, 40], [55, 40], [50, 80], [46, 150], [54, 150]], 200))).toBe('proportions');
  });
  it('rejects mirrored mouth corners', () => {
    expect(landmarkProblem(face([[30, 40], [70, 40], [50, 58], [64, 76], [36, 76]]))).toBe('mirrored');
  });
  it('rejects a nose outside the eye-mouth span', () => {
    expect(landmarkProblem(face([[30, 40], [70, 40], [50, 90], [36, 76], [64, 76]]))).toBe('nose');
    expect(landmarkProblem(face([[30, 40], [70, 40], [50, 30], [36, 76], [64, 76]]))).toBe('nose');
  });
  it('rejects an eye line along the face axis', () => {
    expect(landmarkProblem(face([[50, 30], [50, 70], [50, 58], [30, 80], [70, 80]]))).toBe('axis');
  });
  it('rejects eyes that span the whole box or almost none of it', () => {
    expect(landmarkProblem(face(frontal, 30))).toBe('eye-span');
    expect(landmarkProblem(face(frontal, 1000))).toBe('eye-span');
  });
});

describe('merging the same face seen in several tiles and scales', () => {
  it('keeps the best box, counts votes and remembers the score per level', () => {
    const merged = mergeFaces([f(100, 100, 50, 0.7, 0), f(103, 101, 52, 0.9, 1), f(99, 99, 50, 0.6, 2)]);
    expect(merged).toHaveLength(1);
    expect(merged[0].score).toBe(0.9);
    expect(merged[0].votes).toBe(3);
    expect(merged[0].byLevel).toEqual([0.7, 0.9, 0.6]);
  });
  it('keeps neighbouring faces apart', () => {
    expect(mergeFaces([f(100, 100, 50, 0.9), f(170, 100, 50, 0.8)])).toHaveLength(2);
  });
  it('swallows a small detection inside a bigger one', () => {
    expect(mergeFaces([f(100, 100, 100, 0.9), f(105, 105, 30, 0.5)])).toHaveLength(1);
  });
  it('does not change its input', () => {
    const input = [f(0, 0, 10, 0.5), f(0, 0, 10, 0.6)];
    mergeFaces(input);
    expect(input.map((x) => x.score)).toEqual([0.5, 0.6]);
  });
});

describe('deciding whether a candidate is a face', () => {
  const rules = config.vision.scene.face.rules;
  it('accepts a sure score outright', () => {
    expect(decideFace(rules.sure, [], rules)).toBe(true);
  });
  it('refuses a middling score nobody confirms, and one seen at a single size only', () => {
    expect(decideFace(0.7, [], rules)).toBe(false);
    expect(decideFace(0.7, [0.8, 0.1, 0.05], rules)).toBe(false);
  });
  it('accepts a middling score that the re-looks agree on', () => {
    expect(decideFace(0.7, [0.8, 0.75, 0.4], rules)).toBe(true);
  });
  it('accepts a low score only when every re-look finds it', () => {
    expect(decideFace(0.45, [0.7, 0.8, 0.9], rules)).toBe(true);
    expect(decideFace(0.45, [0.7, 0.8, 0.2], rules)).toBe(false);
  });
});
