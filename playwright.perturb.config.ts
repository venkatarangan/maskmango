import { defineConfig } from '@playwright/test';
import local from './playwright.local.config';

// Local-only perturbation run (npm run test:local:perturb): the ID samples in test-samples/ turned, shrunk, recompressed,
// dimmed and slanted (tests/e2e-local/perturb.spec.ts). Same server and browser as the local config; not part of CI or of
// `npm run test:local`.
export default defineConfig({ ...local, testIgnore: [], testMatch: /perturb\.spec\.ts/ });
