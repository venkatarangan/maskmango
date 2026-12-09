import { test } from './fixtures';

// Canary: proves the egress guard in fixtures.ts still catches a request to another origin.
// It is marked test.fail(), so the suite goes red if the guard ever stops noticing.
test('guard catches a request to another origin', async ({ page }) => {
  test.fail();
  await page.goto('https://example.com/').catch(() => {}); // blocked by the guard, but still recorded
});
