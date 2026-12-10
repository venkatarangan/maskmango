// Time budgets for the browser tests. Every heavy wait goes through here, so one switch covers them all.
// The numbers are tuned for a developer machine; GitHub's 2-core runners run the WASM models (OCR, faces,
// plates, scene text) several times slower, so under CI (the CI variable is set) every budget is multiplied.
// This only makes the tests more patient: a wait still ends the moment its condition holds.
export const CI_SLOWDOWN = process.env.CI ? 3 : 1;

/** A budget for something that does not run in the test's own thread of work (model loads, OCR, Double-check). */
export const scaled = (ms: number): number => ms * CI_SLOWDOWN;

/** The wait for a whole file to be read and masked (OCR, detectors), and for Double-check to finish. */
export const HEAVY = process.env.CI ? 180_000 : 55_000;
