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

const LO = 0.5, HI = 1.05;
const inRange = (p, price) => p.strike >= LO * price && p.strike <= HI * price;
const round = (v, dp) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** dp) / 10 ** dp);

// Yahoo put objects -> [strike, bid, ask, openInterest, volume, yahooIV] rows, strikes 50%-105%
// of the price with a live bid, sorted by strike.
export function trimPuts(puts, price) {
  return puts
    .filter((p) => inRange(p, price) && p.bid > 0)
    .map((p) => [p.strike, p.bid, p.ask, p.openInterest ?? 0, p.volume ?? 0, round(p.impliedVolatility, 4)])
    .sort((a, b) => a[0] - b[0]);
}

// False when the chain looks wiped (market closed, holiday): fewer than half of the puts in
// range have a bid, or none are in range.
export function quotesAlive(puts, price) {
  const near = puts.filter((p) => inRange(p, price));
  return near.length > 0 && near.filter((p) => p.bid > 0).length / near.length >= 0.5;
}
