// Cash-secured puts feed: pure helpers, shared by fetch-puts.js and tests.

const DAY_MS = 86400000;
export const TARGET_DAYS = [7, 14, 30, 90];

const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// Yahoo expiry epochs (00:00 UTC of the expiry date) nearest to 7, 14, 30 and 90 days from now.
// Expiries on or before today are skipped; thin monthly-only chains dedupe to fewer.
export function pickExpiries(epochs, nowMs) {
  const today = utcDate(nowMs);
  const future = epochs.filter((e) => utcDate(e * 1000) > today).sort((a, b) => a - b);
  const picked = new Set();
  for (const days of TARGET_DAYS) {
    const target = nowMs + days * DAY_MS;
    let best = null;
    for (const e of future) if (best === null || Math.abs(e * 1000 - target) < Math.abs(best * 1000 - target)) best = e;
    if (best !== null) picked.add(best);
  }
  return [...picked].sort((a, b) => a - b);
}
