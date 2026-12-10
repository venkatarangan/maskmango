import { defineConfig, devices } from '@playwright/test';
import { CI_SLOWDOWN } from './tests/e2e/timing';

// End-to-end tests run against the production build (`npm run build` first), served by `vite preview`.
export default defineConfig({
  testDir: 'tests/e2e',
  // On GitHub's 2-core runners the WASM models run several times slower (see tests/e2e/timing.ts), so CI gets 3x.
  timeout: 60_000 * CI_SLOWDOWN,
  expect: { timeout: 15_000 * CI_SLOWDOWN },
  fullyParallel: true,
  // Each test runs OCR (WASM, heavy). More than four at once starve each other and time out locally, and the
  // 2-core CI runner only has room for two.
  workers: Number(process.env.PW_WORKERS) || (process.env.CI ? 2 : 4),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: 'http://localhost:4180',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
  webServer: {
    command: 'npx vite preview --port 4180 --strictPort',
    url: 'http://localhost:4180',
    reuseExistingServer: !process.env.CI,
  },
});
