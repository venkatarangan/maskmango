// Local-only regression test on the owner's real photos and ID samples (test-samples/, gitignored).
//
//  * Never runs in CI and never reads anything but test-samples/: the specs skip when the folder is missing.
//  * No PII lives in this file. What must be masked is described in test-samples/expected.json, per sample:
//      { "<file name>": { "output": "sample1", "mustMask": [{ "category", "box": [x, y, w, h], "what" }],
//                         "mustStayVisible": [{ "box": [...], "what" }],
//                         "pendingMask": [...], "pendingStayVisible": [...] } }
//    pending* entries are known gaps (not asserted yet): they are measured and logged so that a fix shows up,
//    then moved to the asserted lists.
//    Boxes are in the sample's own pixels after EXIF rotation (what the app shows).
//  * Masked outputs and the browser's timing are written to ~/tempu/maskmango/samples-out/ (never into the repo).
//
// Run with `npm run test:local` after `npm run build`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../e2e/fixtures';
import { downloadOutput, measure, type Box } from '../e2e/helpers';

const samples = path.resolve(import.meta.dirname, '../../test-samples');
const expectedFile = path.join(samples, 'expected.json');
const outDir = path.join(os.homedir(), 'tempu', 'maskmango', 'samples-out');

interface Expectation {
  /** Output name: <output>-masked.<ext> in samples-out (photos) or ids/ (documents). */
  output: string;
  kind?: 'photo' | 'document';
  /** A rough upper bound for the whole run (seconds); default 240. */
  maxSeconds?: number;
  mustMask: { category: string; box: [number, number, number, number]; what?: string }[];
  mustStayVisible?: { box: [number, number, number, number]; what?: string }[];
  pendingMask?: { category: string; box: [number, number, number, number]; what?: string }[];
  pendingStayVisible?: { box: [number, number, number, number]; what?: string }[];
}

const exists = fs.existsSync(samples) && fs.existsSync(expectedFile);
const expected: Record<string, Expectation> = exists ? JSON.parse(fs.readFileSync(expectedFile, 'utf8')) : {};
const asBox = ([x, y, w, h]: number[]): Box => ({ x, y, w, h });
const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

test.skip(!exists, 'test-samples/expected.json is not here: local-only test');

for (const [file, exp] of Object.entries(expected)) {
  test(`${file}: every expected region is masked and nothing else changes`, async ({ page }) => {
    const src = path.join(samples, file);
    test.skip(!fs.existsSync(src), `${file} is not in test-samples/`);
    const ext = path.extname(file).toLowerCase();
    const mime = MIME[ext] ?? 'image/jpeg';
    test.setTimeout((exp.maxSeconds ?? 240) * 1000 + 60_000);

    await page.goto('/');
    const t0 = Date.now();
    await page.locator('input[type=file]').first().setInputFiles(src);
    // The progress line says which stage is running: note when each one starts (a timing breakdown for the log).
    const stages: string[] = [];
    const watcher = (async () => {
      let last = '';
      const started = Date.now();
      while (!(await page.getByRole('button', { name: /^Download/ }).isVisible().catch(() => false))) {
        const m = (await page.getByTestId('progress-message').textContent({ timeout: 500 }).catch(() => null))?.replace(/[\d.]+%/g, '').trim() ?? '';
        if (m && m !== last) {
          stages.push(`${((Date.now() - started) / 1000).toFixed(0)}s ${m}`);
          last = m;
        }
        await page.waitForTimeout(400).catch(() => {});
        if (Date.now() - started > 600_000) break;
      }
    })();
    await expect(page.getByRole('button', { name: /^Download/ })).toBeVisible({ timeout: (exp.maxSeconds ?? 240) * 1000 });
    const seconds = (Date.now() - t0) / 1000;
    await watcher;
    const summary = (await page.getByTestId('summary').innerText()).replace(/\s+/g, ' ').trim();
    const photoMode = await page.getByTestId('photo-mode').count();
    const chips = await page.locator('.chips .chip').allInnerTexts();
    const out = await downloadOutput(page);

    const dest = path.join(outDir, exp.kind === 'document' ? 'ids' : '');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, `${exp.output}-masked${ext === '.png' ? '.png' : '.jpg'}`), out.bytes);
    console.log(`${file} -> ${exp.output}: ${seconds.toFixed(1)} s, ${photoMode ? 'photo mode' : 'document mode'}; ${summary}; chips: ${chips.join(', ')}\n  stages: ${stages.join(' | ')}`);

    const original = { bytes: fs.readFileSync(src), mime };
    const outImage = { bytes: out.bytes, mime: out.filename.endsWith('.png') ? 'image/png' : 'image/jpeg' };
    const must = exp.mustMask.map((r) => asBox(r.box));
    const { stats } = await measure(page, outImage, must);
    const failures: string[] = [];
    stats.forEach((s, i) => {
      if (s.dark < 0.85) failures.push(`${exp.mustMask[i].category} "${exp.mustMask[i].what ?? ''}" ${exp.mustMask[i].box.join(',')}: ${(s.dark * 100).toFixed(0)}% masked`);
    });
    // Unmasked areas of a JPEG are re-encoded, so allow a little difference; a mask makes a difference of 50 or more.
    const SAME = 8;
    const stay = exp.mustStayVisible ?? [];
    if (stay.length) {
      const { stats: keep } = await measure(page, outImage, stay.map((r) => asBox(r.box)), original);
      keep.forEach((s, i) => {
        if (s.diff >= SAME) failures.push(`must stay visible "${stay[i].what ?? ''}" ${stay[i].box.join(',')}: changed (mean difference ${s.diff.toFixed(1)})`);
      });
    }
    const pendingMask = exp.pendingMask ?? [];
    const pendingStay = exp.pendingStayVisible ?? [];
    if (pendingMask.length || pendingStay.length) {
      const m = (await measure(page, outImage, pendingMask.map((r) => asBox(r.box)))).stats;
      const k = (await measure(page, outImage, pendingStay.map((r) => asBox(r.box)), original)).stats;
      console.log(`  pending (not asserted): ${[...pendingMask.map((r, i) => `${r.category} ${(m[i].dark * 100).toFixed(0)}% masked${m[i].dark >= 0.85 ? ' (FIXED, move to mustMask)' : ''}`), ...pendingStay.map((_, i) => `keep-region ${k[i].diff >= SAME ? 'changed' : 'unchanged (FIXED, move to mustStayVisible)'}`)].join('; ')}`);
    }
    expect(failures, `${must.length - failures.length}/${must.length} expected regions masked`).toEqual([]);
    expect(seconds, 'processing time').toBeLessThan(exp.maxSeconds ?? 240);
  });
}
