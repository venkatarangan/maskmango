import { test, expect } from './fixtures';

// Canary: proves the egress guard in fixtures.ts still catches a request to another origin.
// It is marked test.fail(), so the suite goes red if the guard ever stops noticing.
test('guard catches a request to another origin', async ({ page, offOrigin }) => {
  test.fail();
  await page.goto('https://example.com/').catch(() => {}); // blocked by the guard, but still recorded
  // The guard learns of a request from a browser event that can arrive a moment after goto() has
  // already failed, and the guard's final check runs as soon as this test ends. On a busy CI machine
  // that race made the canary pass by accident, so wait for the guard to have seen the request.
  // If it never does, the wait gives up quietly, the guard's check finds nothing wrong, and the
  // canary itself goes red, which is the point of it.
  await expect.poll(() => offOrigin.length, { timeout: 10_000 }).toBeGreaterThan(0).catch(() => {});
});
