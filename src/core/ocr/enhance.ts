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

/**
 * Contrast-limited adaptive histogram equalisation on the grey channel (in place): the picture is cut into tiles,
 * each tile's levels are spread over the full range (with the spread limited, so noise is not blown up), and every
 * pixel takes a blend of the four nearest tiles' mappings. Faint print on a shadowed, washed-out or very dark photo
 * of a card gets its contrast back where a single global stretch cannot.
 */
export function equaliseLocally(rgba: Uint8ClampedArray, width: number, height: number, tiles = 8, clipLimit = 3): void {
  const tx = Math.max(1, Math.min(tiles, Math.floor(width / 24)));
  const ty = Math.max(1, Math.min(tiles, Math.floor(height / 24)));
  const tw = width / tx;
  const th = height / ty;
  const luts = new Uint8Array(tx * ty * 256);
  const hist = new Uint32Array(256);
  for (let j = 0; j < ty; j++) {
    for (let i = 0; i < tx; i++) {
      hist.fill(0);
      const x0 = Math.floor(i * tw);
      const x1 = Math.floor((i + 1) * tw);
      const y0 = Math.floor(j * th);
      const y1 = Math.floor((j + 1) * th);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[rgba[(y * width + x) * 4]]++;
      const n = Math.max(1, (x1 - x0) * (y1 - y0));
      const limit = Math.max(1, Math.round((clipLimit * n) / 256));
      let excess = 0;
      for (let v = 0; v < 256; v++) {
        if (hist[v] > limit) {
          excess += hist[v] - limit;
          hist[v] = limit;
        }
      }
      const add = Math.floor(excess / 256);
      let rest = excess - add * 256;
      let acc = 0;
      const base = (j * tx + i) * 256;
      for (let v = 0; v < 256; v++) {
        acc += hist[v] + add + (rest-- > 0 ? 1 : 0);
        luts[base + v] = Math.min(255, Math.round((acc * 255) / n));
      }
    }
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.min(ty - 1, Math.max(0, (y + 0.5) / th - 0.5));
    const j0 = Math.floor(fy);
    const j1 = Math.min(ty - 1, j0 + 1);
    const ay = fy - j0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(tx - 1, Math.max(0, (x + 0.5) / tw - 0.5));
      const i0 = Math.floor(fx);
      const i1 = Math.min(tx - 1, i0 + 1);
      const ax = fx - i0;
      const p = (y * width + x) * 4;
      const v = rgba[p];
      const top = luts[(j0 * tx + i0) * 256 + v] * (1 - ax) + luts[(j0 * tx + i1) * 256 + v] * ax;
      const bottom = luts[(j1 * tx + i0) * 256 + v] * (1 - ax) + luts[(j1 * tx + i1) * 256 + v] * ax;
      rgba[p] = rgba[p + 1] = rgba[p + 2] = Math.round(top * (1 - ay) + bottom * ay);
    }
  }
}

/** The contrast recipe: grey, levels stretched, locally equalised, lightly sharpened. */
export function normaliseContrast(rgba: Uint8ClampedArray, width: number, height: number): void {
  toGrey(rgba);
  stretchLevels(rgba, 0.01);
  equaliseLocally(rgba, width, height);
  sharpen(rgba, width, height, 2, 0.6);
}
