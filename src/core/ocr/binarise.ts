// Black-and-white conversion for the second OCR pass (Double-check). Pure functions on pixel arrays.

/** Otsu's threshold for a 256-bin histogram of grey levels: the level that best separates dark from light. */
export function otsuThreshold(histogram: ArrayLike<number>): number {
  let total = 0;
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    total += histogram[i];
    sum += i * histogram[i];
  }
  if (!total) return 128;
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += histogram[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * histogram[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Turns RGBA pixels into pure black or white around their Otsu threshold. Returns the threshold used. */
export function binariseRgba(data: Uint8ClampedArray): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) hist[(data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8]++;
  const t = otsuThreshold(hist);
  for (let i = 0; i < data.length; i += 4) {
    const v = ((data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8) > t ? 255 : 0;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  return t;
}
