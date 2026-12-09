// YuNet face detector (OpenCV Zoo face_detection_yunet, MIT) on onnxruntime-web: preprocessing, decoding of
// the 12 outputs (cls/obj/bbox/kps for strides 8, 16, 32), and a landmark sanity check that rejects the
// pillars, textures and sign lettering a loose detector threshold lets through. All pure.
import type { BBox } from '../types';
import type { Pixels, TensorData } from './raster';

export interface Point {
  x: number;
  y: number;
}

export interface YuNetFace {
  box: BBox;
  score: number;
  /** Right eye, left eye, nose tip, right mouth corner, left mouth corner (the subject's right = the image's left). */
  landmarks: [Point, Point, Point, Point, Point];
}

export const YUNET_STRIDES = [8, 16, 32] as const;

/** Edge lengths must be a multiple of the largest stride. */
export const padTo32 = (n: number) => Math.ceil(n / 32) * 32;

/**
 * RGBA pixels as the model's input: planar BGR, 0..255 floats (no normalisation), padded at the right and
 * bottom to a multiple of 32 with mid-grey.
 */
export function yunetInput(px: Pixels): TensorData {
  const w = padTo32(px.width);
  const h = padTo32(px.height);
  const plane = w * h;
  const data = new Float32Array(3 * plane).fill(114);
  for (let y = 0; y < px.height; y++) {
    for (let x = 0; x < px.width; x++) {
      const s = (y * px.width + x) * 4;
      const d = y * w + x;
      data[d] = px.data[s + 2]; // B
      data[plane + d] = px.data[s + 1]; // G
      data[2 * plane + d] = px.data[s]; // R
    }
  }
  return { data, dims: [1, 3, h, w] };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Faces from the raw outputs for an input of `inW` x `inH` (already padded). Boxes and landmarks are in input
 * pixels. Only candidates scoring at least `minScore` are decoded; no suppression here.
 */
export function decodeYuNet(out: Record<string, TensorData>, inW: number, inH: number, minScore: number): YuNetFace[] {
  const faces: YuNetFace[] = [];
  for (const s of YUNET_STRIDES) {
    const cls = out[`cls_${s}`]?.data;
    const obj = out[`obj_${s}`]?.data;
    const bbox = out[`bbox_${s}`]?.data;
    const kps = out[`kps_${s}`]?.data;
    if (!cls || !obj || !bbox || !kps) throw new Error('Unexpected face model outputs');
    const cols = Math.floor(inW / s);
    const rows = Math.floor(inH / s);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
        if (score < minScore) continue;
        const cx = (c + bbox[i * 4]) * s;
        const cy = (r + bbox[i * 4 + 1]) * s;
        const w = Math.exp(bbox[i * 4 + 2]) * s;
        const h = Math.exp(bbox[i * 4 + 3]) * s;
        const landmarks = Array.from({ length: 5 }, (_, n) => ({ x: (kps[i * 10 + 2 * n] + c) * s, y: (kps[i * 10 + 2 * n + 1] + r) * s })) as YuNetFace['landmarks'];
        faces.push({ box: { x: cx - w / 2, y: cy - h / 2, w, h }, score, landmarks });
      }
    }
  }
  return faces;
}

export interface LandmarkRules {
  /** Eye-to-mouth distance over eye-to-eye distance: frontal faces are about 1.0-1.4; profiles are larger. */
  minMouthOverEyes: number;
  maxMouthOverEyes: number;
  /** Largest angle (degrees) the eye line may be off perpendicular to the eyes-to-mouth axis. */
  maxAxisSkew: number;
  /** Eye distance over box width. */
  minEyesOverBox: number;
  maxEyesOverBox: number;
}

export const DEFAULT_LANDMARK_RULES: LandmarkRules = {
  minMouthOverEyes: 0.45,
  maxMouthOverEyes: 3.2,
  maxAxisSkew: 40,
  minEyesOverBox: 0.08,
  maxEyesOverBox: 0.9,
};

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Do the five landmarks form a face? Rotation does not matter (a head tilted in a crowd), order does: the
 * mouth is on the far side of the eyes from where the "up" of the face points, the nose lies between, and
 * the mouth corners sit on the same sides as the matching eyes. Returns the reason it is not, or null.
 */
export function landmarkProblem(f: YuNetFace, rules: LandmarkRules = DEFAULT_LANDMARK_RULES): string | null {
  const [e1, e2, nose, m1, m2] = f.landmarks;
  const eyeMid = { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 };
  const mouthMid = { x: (m1.x + m2.x) / 2, y: (m1.y + m2.y) / 2 };
  const eyes = dist(e1, e2);
  const down = { x: mouthMid.x - eyeMid.x, y: mouthMid.y - eyeMid.y };
  const downLen = Math.hypot(down.x, down.y);
  if (eyes < 1e-3 || downLen < 1e-3) return 'degenerate';
  const ratio = downLen / eyes;
  if (ratio < rules.minMouthOverEyes || ratio > rules.maxMouthOverEyes) return 'proportions';
  const cos = Math.abs((e2.x - e1.x) * down.x + (e2.y - e1.y) * down.y) / (eyes * downLen);
  const offPerpendicular = (Math.asin(Math.min(1, cos)) * 180) / Math.PI; // 0 = eye line perpendicular to the axis
  if (offPerpendicular > rules.maxAxisSkew) return 'axis';
  // Left and right: the first eye and the first mouth corner are on the same side of the face axis.
  const side = (p: Point) => down.x * (p.y - eyeMid.y) - down.y * (p.x - eyeMid.x);
  if (side(e1) * side(m1) < 0 || side(e2) * side(m2) < 0) return 'mirrored';
  // The nose lies between the eyes and the mouth along the axis.
  const t = ((nose.x - eyeMid.x) * down.x + (nose.y - eyeMid.y) * down.y) / (downLen * downLen);
  if (t < 0.1 || t > 1.0) return 'nose';
  const eb = eyes / Math.max(1, f.box.w);
  if (eb < rules.minEyesOverBox || eb > rules.maxEyesOverBox) return 'eye-span';
  return null;
}

export const plausibleLandmarks = (f: YuNetFace, rules?: LandmarkRules) => landmarkProblem(f, rules) === null;
