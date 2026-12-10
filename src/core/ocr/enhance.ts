// A second look for small, soft pictures (phone photos and screenshots of ID cards, a few hundred pixels
// wide): the page enlarged, its levels stretched and its edges sharpened reads numbers and small labels that
// the plain enlarged copy loses. Pure functions over pixels, tested in Node.

/** Grey levels of RGBA pixels, in place (R, G and B all set to the grey; alpha untouched). */
export function toGrey(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const y = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = y;
  }
}

/** Stretches the grey levels so that the darkest `clip` and lightest `clip` share of the pixels become 0 and 255. */
export function stretchLevels(rgba: Uint8ClampedArray, clip = 0.02): void {
  const hist = new Uint32Array(256);
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) hist[rgba[i]]++;
  let lo = 0;
  let hi = 255;
  let acc = 0;
  while (lo < 255 && (acc += hist[lo]) < n * clip) lo++;
  acc = 0;
  while (hi > 0 && (acc += hist[hi]) < n * clip) hi--;
  if (hi - lo < 16) return; // an almost flat picture: nothing to stretch
  const k = 255 / (hi - lo);
  for (let i = 0; i < rgba.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round((rgba[i] - lo) * k)));
    rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
  }
}

/** Box blur of the grey channel with a (2r+1) window, two separable passes with running sums. */
function boxBlur(grey: Uint8Array, width: number, height: number, r: number): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const span = 2 * r + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += grey[y * width + Math.min(width - 1, Math.max(0, x))];
    for (let x = 0; x < width; x++) {
      tmp[y * width + x] = sum / span;
      sum += grey[y * width + Math.min(width - 1, x + r + 1)] - grey[y * width + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(height - 1, Math.max(0, y)) * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / span;
      sum += tmp[Math.min(height - 1, y + r + 1) * width + x] - tmp[Math.max(0, y - r) * width + x];
    }
  }
  return out;
}

/** Unsharp mask on the grey channel: v + amount * (v - blur(v)). */
export function sharpen(rgba: Uint8ClampedArray, width: number, height: number, radius = 2, amount = 1.2): void {
  const grey = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < grey.length; i++, p += 4) grey[i] = rgba[p];
  const blur = boxBlur(grey, width, height, radius);
  for (let i = 0, p = 0; i < grey.length; i++, p += 4) {
    const v = Math.max(0, Math.min(255, Math.round(grey[i] + amount * (grey[i] - blur[i]))));
    rgba[p] = rgba[p + 1] = rgba[p + 2] = v;
  }
}

/** Knobs of the recipe (a mutable object only so that experiments can turn them). */
export const tuning = { clip: 0.02, radius: 2, amount: 1.2 };

/** The whole recipe: grey, stretched levels, sharpened. */
export function enhanceForOcr(rgba: Uint8ClampedArray, width: number, height: number): void {
  toGrey(rgba);
  stretchLevels(rgba, tuning.clip);
  sharpen(rgba, width, height, tuning.radius, tuning.amount);
}
