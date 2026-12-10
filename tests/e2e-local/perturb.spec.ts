// Local-only robustness test (v0.5.2): the same ID samples as real-samples.spec.ts, each also photographed badly - turned
// +-3 degrees, saved as JPEG at quality 60, shrunk to 0.7x, enlarged 1.5x, cropped by 5%, low brightness/contrast, and seen at a
// slant (perspective). The variants are made here, in the browser, from test-samples/ and held in memory; the masked outputs are
// written to ~/tempu/maskmango/perturb-out/ (never into the repo). Skipped when test-samples/ is absent; never run in CI.
//
// A region counts when >= 85% of its (mapped) box is masked; a keep-region is violated when its pixels change. The run prints a
// table per variant type and fails when a type falls below MIN_PASS (of the must-mask regions) or when the variants change
// more keep-regions than MAX_KEEP_BAD allows.
//
// Run with `npm run test:local:perturb` after `npm run build`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../e2e/fixtures';
import { measure, type Box } from '../e2e/helpers';

const samples = path.resolve(import.meta.dirname, '../../test-samples');
const expectedFile = path.join(samples, 'expected.json');
const outDir = path.join(os.homedir(), 'tempu', 'maskmango', 'perturb-out');
const exists = fs.existsSync(samples) && fs.existsSync(expectedFile);
test.skip(!exists, 'test-samples/expected.json is not here: local-only test');

type Rect = [number, number, number, number];
interface Expectation {
  kind?: 'photo' | 'document';
  mustMask: { category: string; box: Rect; what?: string }[];
  mustStayVisible?: { box: Rect; what?: string }[];
}
const expected: Record<string, Expectation> = exists ? JSON.parse(fs.readFileSync(expectedFile, 'utf8')) : {};
const documents = Object.entries(expected).filter(([, e]) => e.kind === 'document');

const VARIANTS = ['orig', 'rot+3', 'rot-3', 'jpeg60', 'scale0.7', 'scale1.5', 'crop5', 'bc', 'persp'] as const;
/**
 * Lowest share of the must-mask regions each variant type has to get: a regression guard set just under what v0.5.2 reaches
 * (the goal is 0.9 for every type; the weak spots are listed in CHANGELOG.md). The originals must all be masked.
 */
const MIN_PASS: Record<string, number> = { orig: 1, 'rot+3': 0.72, 'rot-3': 0.68, jpeg60: 0.78, 'scale0.7': 0.68, 'scale1.5': 0.7, crop5: 0.78, bc: 0.82, persp: 0.68 };
const MAX_KEEP_BAD = 0.15; // of the keep-regions, per variant type
const MASKED = 0.85;
const SAME = 8;
const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

interface Made {
  b64: string;
  mime: string;
  width: number;
  height: number;
  /** Where each source rectangle went (axis-aligned, shrunk to lie inside the turned or slanted box). */
  rects: Rect[];
}

/** Runs in the page: makes the variant of an image and maps rectangles into it. */
async function make(page: import('@playwright/test').Page, b64: string, mime: string, kind: string, rects: Rect[]): Promise<Made> {
  return page.evaluate(
    async ({ b64, mime, kind, rects }) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([arr], { type: mime }));
      const W = bmp.width;
      const H = bmp.height;
      let canvas = new OffscreenCanvas(W, H);
      let ctx = canvas.getContext('2d')!;
      let outMime = 'image/png';
      let map = (r: number[]): number[] => r;
      const edge = () => {
        // the page edge colour: the mean of the top row
        const c = new OffscreenCanvas(W, 1).getContext('2d')!;
        c.drawImage(bmp, 0, 0, W, 1);
        const d = c.getImageData(0, 0, W, 1).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < W; i++) { r += d[i * 4]; g += d[i * 4 + 1]; b += d[i * 4 + 2]; }
        return `rgb(${Math.round(r / W)},${Math.round(g / W)},${Math.round(b / W)})`;
      };
      const rot = (deg: number) => {
        const a = (deg * Math.PI) / 180;
        ctx.fillStyle = edge();
        ctx.fillRect(0, 0, W, H);
        ctx.translate(W / 2, H / 2);
        ctx.rotate(a);
        ctx.translate(-W / 2, -H / 2);
        ctx.drawImage(bmp, 0, 0);
        const s = Math.abs(Math.sin(a));
        map = ([x, y, w, h]) => {
          const cx = x + w / 2 - W / 2, cy = y + h / 2 - H / 2;
          const nx = W / 2 + cx * Math.cos(a) - cy * Math.sin(a), ny = H / 2 + cx * Math.sin(a) + cy * Math.cos(a);
          const w2 = Math.max(3, w * 0.92), h2 = Math.max(3, h - w * s);
          return [nx - w2 / 2, ny - h2 / 2, w2, h2];
        };
      };
      if (kind === 'orig') ctx.drawImage(bmp, 0, 0);
      else if (kind === 'rot+3') rot(3);
      else if (kind === 'rot-3') rot(-3);
      else if (kind === 'jpeg60') { ctx.drawImage(bmp, 0, 0); outMime = 'image/jpeg'; }
      else if (kind === 'scale0.7' || kind === 'scale1.5') {
        const k = kind === 'scale0.7' ? 0.7 : 1.5;
        canvas = new OffscreenCanvas(Math.round(W * k), Math.round(H * k));
        ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        map = ([x, y, w, h]) => [x * k, y * k, w * k, h * k];
      } else if (kind === 'crop5') {
        const dx = Math.round(W * 0.05), dy = Math.round(H * 0.05);
        canvas = new OffscreenCanvas(W - 2 * dx, H - 2 * dy);
        ctx = canvas.getContext('2d')!;
        ctx.drawImage(bmp, -dx, -dy);
        map = ([x, y, w, h]) => [x - dx, y - dy, w, h];
      } else if (kind === 'bc') {
        ctx.filter = 'brightness(1.3) contrast(0.6)';
        ctx.drawImage(bmp, 0, 0);
      } else if (kind === 'persp') {
        // the top edge pulled in by 6% on each side and the right edge lowered a little: a card held at a slant
        const src = new OffscreenCanvas(W, H);
        src.getContext('2d')!.drawImage(bmp, 0, 0);
        const sd = src.getContext('2d')!.getImageData(0, 0, W, H);
        const dst = ctx.createImageData(W, H);
        const q = [[W * 0.06, H * 0.02], [W * 0.94, H * 0.06], [W, H], [0, H * 0.97]];
        // bilinear quad: dest (u,v) in [0,1]^2 -> point in the slanted quad; inverted by a few Newton steps
        const fwd = (u: number, v: number) => {
          const [a, b, c, d] = q;
          const top = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
          const bot = [d[0] + (c[0] - d[0]) * u, d[1] + (c[1] - d[1]) * u];
          return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v];
        };
        const fill = edge().match(/\d+/g)!.map(Number);
        // inverse by sampling dest pixels: for every source pixel, scatter is lossy, so invert numerically per dest pixel
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            let u = x / W, v = y / H;
            for (let it = 0; it < 6; it++) {
              const [px, py] = fwd(u, v);
              const e = 1e-3;
              const [pu, qu] = fwd(u + e, v), [pv, qv] = fwd(u, v + e);
              const j11 = (pu - px) / e, j21 = (qu - py) / e, j12 = (pv - px) / e, j22 = (qv - py) / e;
              const det = j11 * j22 - j12 * j21 || 1e-9;
              const dx = x - px, dy = y - py;
              u += (dx * j22 - dy * j12) / det;
              v += (-dx * j21 + dy * j11) / det;
            }
            const o = (y * W + x) * 4;
            if (u < 0 || u > 1 || v < 0 || v > 1) { dst.data[o] = fill[0]; dst.data[o + 1] = fill[1]; dst.data[o + 2] = fill[2]; dst.data[o + 3] = 255; continue; }
            const sx = Math.min(W - 1.001, u * W), sy = Math.min(H - 1.001, v * H);
            const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
            for (let ch = 0; ch < 4; ch++) {
              const p = (xx: number, yy: number) => sd.data[(yy * W + xx) * 4 + ch];
              dst.data[o + ch] = p(x0, y0) * (1 - fx) * (1 - fy) + p(x0 + 1, y0) * fx * (1 - fy) + p(x0, y0 + 1) * (1 - fx) * fy + p(x0 + 1, y0 + 1) * fx * fy;
            }
          }
        }
        ctx.putImageData(dst, 0, 0);
        map = ([x, y, w, h]) => {
          const [cx, cy] = fwd((x + w / 2) / W, (y + h / 2) / H);
          const [rx] = fwd((x + w) / W, (y + h / 2) / H), [lx] = fwd(x / W, (y + h / 2) / H);
          const [, ty] = fwd((x + w / 2) / W, y / H), [, by] = fwd((x + w / 2) / W, (y + h) / H);
          const w2 = Math.max(3, (rx - lx) * 0.9), h2 = Math.max(3, (by - ty) - (rx - lx) * 0.06);
          return [cx - w2 / 2, cy - h2 / 2, w2, h2];
        };
      }
      const blob = await canvas.convertToBlob(outMime === 'image/jpeg' ? { type: 'image/jpeg', quality: 0.6 } : { type: 'image/png' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return { b64: btoa(s), mime: outMime, width: canvas.width, height: canvas.height, rects: rects.map((r) => map(r) as Rect) };
    },
    { b64, mime, kind, rects },
  );
}

const tally: Record<string, { pass: number; total: number; keepBad: number; keepTotal: number }> = {};
const lines: string[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(30 * 60_000);

for (const [file, exp] of documents) {
  test(`${file}: masked under bad photography`, async ({ page }) => {
    const src = path.join(samples, file);
    test.skip(!fs.existsSync(src), `${file} is not in test-samples/`);
    const mime = MIME[path.extname(file).toLowerCase()] ?? 'image/jpeg';
    const b64 = fs.readFileSync(src).toString('base64');
    const must = exp.mustMask.map((r) => r.box);
    const keep = (exp.mustStayVisible ?? []).map((r) => r.box);
    fs.mkdirSync(outDir, { recursive: true });
    await page.goto('/');
    for (const kind of VARIANTS) {
      const v = await make(page, b64, mime, kind, [...must, ...keep]);
      const bytes = Buffer.from(v.b64, 'base64');
      const ext = v.mime === 'image/jpeg' ? 'jpg' : 'png';
      await page.reload();
      await page.locator('input[type=file]').first().setInputFiles({ name: `variant.${ext}`, mimeType: v.mime, buffer: bytes });
      await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: 120_000 });
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Download/ }).click()]);
      const out = fs.readFileSync(await download.path());
      const outMime = download.suggestedFilename().endsWith('.png') ? 'image/png' : 'image/jpeg';
      fs.writeFileSync(path.join(outDir, `${path.parse(file).name}__${kind}-masked.${outMime === 'image/png' ? 'png' : 'jpg'}`), out);
      const inside = (r: Rect) => r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= v.width && r[1] + r[3] <= v.height;
      const mustRects = v.rects.slice(0, must.length);
      const keepRects = v.rects.slice(must.length);
      const t = (tally[kind] ??= { pass: 0, total: 0, keepBad: 0, keepTotal: 0 });
      const asBox = (r: Rect): Box => ({ x: r[0], y: r[1], w: r[2], h: r[3] });
      const usable = mustRects.map((r, i) => [r, i] as const).filter(([r]) => inside(r));
      const { stats } = await measure(page, { bytes: out, mime: outMime }, usable.map(([r]) => asBox(r)));
      const missed: string[] = [];
      stats.forEach((s, i) => {
        t.total++;
        if (s.dark >= MASKED) t.pass++;
        else missed.push(`${exp.mustMask[usable[i][1]].category} "${exp.mustMask[usable[i][1]].what ?? ''}" ${(s.dark * 100).toFixed(0)}%`);
      });
      const keepUsable = keepRects.filter(inside);
      if (keepUsable.length && v.mime === outMime) {
        const { stats: ks } = await measure(page, { bytes: out, mime: outMime }, keepUsable.map(asBox), { bytes, mime: v.mime });
        ks.forEach((s) => {
          t.keepTotal++;
          if (s.diff >= SAME) t.keepBad++;
        });
      }
      lines.push(`${file} ${kind}: ${stats.length - missed.length}/${stats.length}${missed.length ? ` missed: ${missed.join('; ')}` : ''}`);
    }
  });
}

test('every variant type holds up', () => {
  console.log(lines.join('\n'));
  const table = VARIANTS.map((k) => {
    const t = tally[k] ?? { pass: 0, total: 0, keepBad: 0, keepTotal: 0 };
    return `${k.padEnd(9)} ${t.pass}/${t.total} must-mask   keep violations ${t.keepBad}/${t.keepTotal}`;
  });
  console.log(`\nPerturbation results\n${table.join('\n')}`);
  for (const k of VARIANTS) {
    const t = tally[k];
    expect(t, `${k} ran`).toBeTruthy();
    expect(t.pass / Math.max(1, t.total), `${k}: share of must-mask regions masked`).toBeGreaterThanOrEqual(MIN_PASS[k]);
    expect(t.keepBad / Math.max(1, t.keepTotal), `${k}: share of keep-regions changed`).toBeLessThanOrEqual(MAX_KEEP_BAD);
  }
});
