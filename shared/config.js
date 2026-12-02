// Request pacing the collector uses between pages. The web app reads it to estimate refresh time.
export const CONFIG = Object.freeze({
  gapMinMs: 3000,
  gapMaxMs: 6000,
  jitterMs: 500,
  pageTimeoutMs: 25000,
  maxPages: 20,
  largeMaxPages: 102,
});
