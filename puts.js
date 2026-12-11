// Cash-secured puts feed: pure helpers, shared by fetch-puts.js and tests.

const DAY_MS = 86400000;
export const TARGET_DAYS = [7, 14, 30, 45, 60, 90];

const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// Standard monthly expiries: the third Friday (day 15-21), or the Thursday before it when the
// Friday is a market holiday and isn't listed (Juneteenth, Good Friday).
function monthlies(epochs) {
  const out = [];
  for (const e of epochs) {
    const d = new Date(e * 1000), dom = d.getUTCDate(), dow = d.getUTCDay();
    if (dow === 5 && dom >= 15 && dom <= 21) out.push(e);
    else if (dow === 4 && dom >= 14 && dom <= 20 && !epochs.includes(e + 86400)) out.push(e);
  }
  return out;
}

const nearest = (list, target) => list.reduce((a, e) => (a === null || Math.abs(e * 1000 - target) < Math.abs(a * 1000 - target) ? e : a), null);

// Yahoo expiry epochs (00:00 UTC of the expiry date): the nearest to 7 and 14 days from now
// (weeklies welcome), then the standard monthly nearest to 30, 45, 60 and 90 days (any expiry
// when a chain lists no monthlies). Expiries on or before today are skipped; duplicates merge.
export function pickExpiries(epochs, nowMs) {
  const today = utcDate(nowMs);
  const future = epochs.filter((e) => utcDate(e * 1000) > today).sort((a, b) => a - b);
  const monthly = monthlies(future);
  const picked = new Set();
  for (const days of TARGET_DAYS) {
    const pool = days >= 30 && monthly.length ? monthly : future;
    const best = nearest(pool, nowMs + days * DAY_MS);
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

const CALL_LO = 0.95, CALL_HI = 2;

// Yahoo call objects -> the same rows, strikes 95%-200% of the price with a live bid, sorted by
// strike. 200% reaches the ~10%-called strike at 90 days for implied volatility up to ~130%.
export function trimCalls(calls, price) {
  return calls
    .filter((p) => p.strike >= CALL_LO * price && p.strike <= CALL_HI * price && p.bid > 0)
    .map((p) => [p.strike, p.bid, p.ask, p.openInterest ?? 0, p.volume ?? 0, round(p.impliedVolatility, 4)])
    .sort((a, b) => a[0] - b[0]);
}

// Puts or calls. False when the chain looks wiped: fewer than half of the options near the money (95%-105% of
// the price) have a bid, or there are none. Far strikes often have no bid on a live chain
// (KO on Dec 10 2026: 15 of 34 bid in 50%-105%, 14 of 17 in 90%-105%), so only the band where
// a live market always quotes is checked.
export function quotesAlive(opts, price) {
  const near = opts.filter((p) => p.strike >= 0.95 * price && p.strike <= HI * price);
  return near.length > 0 && near.filter((p) => p.bid > 0).length / near.length >= 0.5;
}

const dayNum = (iso) => Date.parse(iso + 'T00:00:00Z') / DAY_MS;
const isoOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

// Next ex-dividend date. A declared future one (from dividends.json) wins; otherwise the last
// ex-date plus the median gap between the last few, rolled forward past today, with the last
// amount. null without a declared date and fewer than 2 past ones.
export function nextExDiv(history, declared, todayIso) {
  const fut = declared.filter((d) => d.exDate >= todayIso).sort((a, b) => (a.exDate < b.exDate ? -1 : 1));
  if (fut.length) return { date: fut[0].exDate, amount: fut[0].amount, est: false };
  const h = [...history].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-5);
  if (h.length < 2) return null;
  const gaps = h.slice(1).map((x, i) => dayNum(x.date) - dayNum(h[i].date)).sort((a, b) => a - b);
  const gap = gaps[Math.floor((gaps.length - 1) / 2)];
  if (!(gap > 0)) return null;
  const today = dayNum(todayIso);
  let next = dayNum(h.at(-1).date) + gap;
  while (next < today) next += gap;
  return { date: isoOf(next), amount: h.at(-1).amount, est: true };
}

// The next earnings report from the options quote: New York date, and whether Yahoo marks it
// estimated. Null when Yahoo has none (ETFs) or it is before today.
export function nextEarnings(q, todayIso) {
  const ts = q.earningsTimestampStart ?? q.earningsTimestamp;
  if (!Number.isFinite(ts)) return null;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ts * 1000));
  return date < todayIso ? null : { date, est: q.isEarningsDateEstimate === true };
}

const ISO_DAY = /^\d{4}-\d\d-\d\d$/;
const okTime = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
const okRow = (r) => Array.isArray(r) && r.length === 6 && r.slice(0, 3).every(Number.isFinite);
const okExDiv = (x) => x === null || (x && ISO_DAY.test(x.date) && Number.isFinite(x.amount) && typeof x.est === 'boolean');
const okEarnings = (x) => x === undefined || x === null || (x && ISO_DAY.test(x.date) && typeof x.est === 'boolean');
const okName = (n) => n === undefined || (typeof n === 'string' && n.length > 0);
// key: 'puts' or 'calls', the list each expiry carries.
const okTicker = (t, key) => t && t.price > 0 && okName(t.name) && okTime(t.asOf) && Number.isFinite(t.divYield) && t.divYield >= 0 &&
  okExDiv(t.nextExDiv) && okEarnings(t.nextEarnings) && Array.isArray(t.expiries) &&
  t.expiries.every((e) => e && ISO_DAY.test(e.date) && Array.isArray(e[key]) && e[key].every(okRow));

function validateFeed(d, key) {
  if (!d || typeof d !== 'object' || !okTime(d.generated) || !Number.isFinite(d.rate)) return false;
  const t = d.tickers && typeof d.tickers === 'object' ? Object.values(d.tickers) : [];
  return t.length > 0 && t.every((x) => okTicker(x, key));
}

// Shape checks before puts.json / calls.json are written (the site pages run the same rules).
export const validatePutsData = (d) => validateFeed(d, 'puts');
export const validateCallsData = (d) => validateFeed(d, 'calls');
