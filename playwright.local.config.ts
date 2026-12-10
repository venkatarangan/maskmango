import { defineConfig, devices } from '@playwright/test';

// Local-only regression run against the owner's real photos and ID samples in test-samples/ (gitignored, never
// committed, never uploaded). `npm run build` first. CI does not run this: the main config's testDir is tests/e2e.
// The specs skip themselves when test-samples/ is missing.
export default defineConfig({
  testDir: 'tests/e2e-local',
  testIgnore: /perturb\.spec\.ts/, // the slow robustness run has its own command: npm run test:local:perturb
  timeout: 10 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1, // the photos are big and the engines heavy; one at a time gives honest timings
  retries: 0,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4182', trace: 'off' },
  projects: [{ name: 'local', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npx vite preview --port 4182 --strictPort',
    url: 'http://localhost:4182',
    reuseExistingServer: true,
  },
});
