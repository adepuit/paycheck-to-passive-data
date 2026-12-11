import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickExpiries, trimPuts, trimCalls, quotesAlive, nextExDiv, nextEarnings, validatePutsData, validateCallsData } from './puts.js';

const day = (iso) => Date.parse(iso + 'T00:00:00Z') / 1000; // Yahoo epochs are 00:00 UTC of the date

test('pickExpiries: nearest for 7 and 14 days; the standard monthly for 30, 45, 60 and 90', () => {
  const now = Date.parse('2026-12-09T20:00:00Z');
  const exps = ['2026-12-09', '2026-12-11', '2026-12-18', '2026-12-24', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29', '2027-02-05', '2027-02-19', '2027-03-19', '2027-06-18'].map(day);
  // 7d -> Dec 18; 14d -> Dec 24 (weekly); monthlies (third Fridays) Dec 18, Jan 15, Feb 19, Mar 19, Jun 18:
  // 30d (Jan 8) and 45d (Jan 23) -> Jan 15; 60d (Feb 7) -> Feb 19; 90d (Mar 9) -> Mar 19.
  // The weeklies Jan 8, Jan 22 and Feb 5 are nearer their targets but are passed over.
  assert.deepEqual(pickExpiries(exps, now), ['2026-12-18', '2026-12-24', '2027-01-15', '2027-02-19', '2027-03-19'].map(day));
});
test('pickExpiries: a holiday monthly on Thursday counts; a Thursday daily beside its Friday does not', () => {
  const now = Date.parse('2026-05-15T20:00:00Z');
  // Jun 19 2026 (third Friday) is Juneteenth, so June's monthly is Thu Jun 18. In July both
  // Thu Jul 16 (a daily) and Fri Jul 17 (the monthly) are listed.
  const exps = ['2026-05-22', '2026-05-29', '2026-06-12', '2026-06-18', '2026-06-26', '2026-07-16', '2026-07-17', '2026-08-21'].map(day);
  // 7d -> May 22; 14d -> May 29; 30d (Jun 14) and 45d (Jun 29) -> Jun 18; 60d (Jul 14) -> Jul 17; 90d (Aug 13) -> Aug 21
  assert.deepEqual(pickExpiries(exps, now), ['2026-05-22', '2026-05-29', '2026-06-18', '2026-07-17', '2026-08-21'].map(day));
});
test('pickExpiries: no monthlies listed -> nearest expiry for every target', () => {
  const now = Date.parse('2026-12-09T20:00:00Z');
  const exps = ['2026-12-11', '2026-12-24', '2027-01-08', '2027-01-22', '2027-02-05', '2027-03-05'].map(day);
  assert.deepEqual(pickExpiries(exps, now), ['2026-12-11', '2026-12-24', '2027-01-08', '2027-01-22', '2027-02-05', '2027-03-05'].map(day));
});
test('pickExpiries: monthly-only chain dedupes to fewer expiries', () => {
  const now = Date.parse('2026-12-09T20:00:00Z');
  const exps = ['2026-12-18', '2027-01-15', '2027-02-19', '2027-03-19'].map(day);
  // 7d and 14d -> Dec 18; 30d and 45d -> Jan 15; 60d -> Feb 19; 90d -> Mar 19
  assert.deepEqual(pickExpiries(exps, now), ['2026-12-18', '2027-01-15', '2027-02-19', '2027-03-19'].map(day));
});
test('pickExpiries: empty list -> empty', () => {
  assert.deepEqual(pickExpiries([], Date.now()), []);
});

const yp = (strike, bid, ask, extra = {}) => ({ strike, bid, ask, openInterest: 10, volume: 2, impliedVolatility: 0.25, ...extra });

test('trimPuts: keeps 50%-105% of price with bid > 0, as rows sorted by strike', () => {
  const raw = [yp(40, 0.01, 0.02), yp(50, 0.05, 0.10), yp(90, 1, 1.2), yp(100, 0, 0.5), yp(105, 6, 6.4), yp(106, 7, 7.5),
    yp(95, 2, 2.2, { openInterest: undefined, volume: undefined })];
  assert.deepEqual(trimPuts(raw, 100), [
    [50, 0.05, 0.1, 10, 2, 0.25], [90, 1, 1.2, 10, 2, 0.25], [95, 2, 2.2, 0, 0, 0.25], [105, 6, 6.4, 10, 2, 0.25]]);
});

test('quotesAlive: false when fewer than half of in-range puts have a bid', () => {
  assert.equal(quotesAlive([yp(90, 1, 1.1), yp(95, 0, 0), yp(100, 0, 0)], 100), false); // 1 of 3
  assert.equal(quotesAlive([yp(90, 1, 1.1), yp(95, 2, 2.1), yp(100, 0, 0)], 100), true); // 2 of 3
  assert.equal(quotesAlive([yp(10, 1, 1.1)], 100), false); // nothing in range
});

const h = (pairs) => pairs.map(([date, amount]) => ({ date, amount }));

test('nextExDiv: declared future ex-date wins', () => {
  const hist = h([['2026-06-15', 0.53], ['2026-09-15', 0.53], ['2026-12-01', 0.53]]);
  assert.deepEqual(nextExDiv(hist, [{ exDate: '2027-03-13', amount: 0.55 }], '2026-12-09'),
    { date: '2027-03-13', amount: 0.55, est: false });
});

test('nextExDiv: estimated as last + median gap, rolled past today', () => {
  // SCHD-like: gaps 105, 91, 91 -> median 91; Sep 23 + 91 = Dec 23
  const hist = h([['2025-12-10', 0.278], ['2026-03-25', 0.257], ['2026-06-24', 0.253], ['2026-09-23', 0.267]]);
  assert.deepEqual(nextExDiv(hist, [], '2026-12-09'), { date: '2026-12-23', amount: 0.267, est: true });
  // monthly, last one long past: keep adding the gap until on/after today
  const m = h([['2026-08-01', 0.3], ['2026-09-01', 0.3], ['2026-10-01', 0.3]]);
  assert.equal(nextExDiv(m, [], '2026-12-09').date >= '2026-12-09', true);
});

test('nextExDiv: past declared dates ignored; under 2 history points and nothing declared -> null', () => {
  assert.equal(nextExDiv(h([['2026-09-15', 0.5]]), [{ exDate: '2026-12-01', amount: 0.5 }], '2026-12-09'), null);
});

const good = () => ({ generated: '2026-12-09T21:00:00Z', rate: 0.043, tickers: {
  KO: { price: 70, asOf: '2026-12-09T21:00:00Z', divYield: 0.029, nextExDiv: null,
    expiries: [{ date: '2026-12-18', puts: [[65, 0.1, 0.15, 10, 1, 0.2]] }] } } });

test('validatePutsData: accepts good, rejects broken shapes', () => {
  assert.equal(validatePutsData(good()), true);
  for (const bad of [
    (d) => { d.tickers = {}; },
    (d) => { d.rate = 'x'; },
    (d) => { d.tickers.KO.price = 0; },
    (d) => { d.tickers.KO.expiries[0].date = '12/18'; },
    (d) => { d.tickers.KO.expiries[0].puts[0] = [65, 0.1]; },
  ]) { const d = good(); bad(d); assert.equal(validatePutsData(d), false); }
});

test('quotesAlive: a live chain with unbid far strikes still counts (KO, Dec 10 2026)', () => {
  const ko = [[82.5, 0], [84, 0], [85, 0.01], [86, 0], [87, 0], [88, 0], [89, 0], [90, 0.05], [92, 0.17], [94, 0.44], [95, 0.75],
    [96, 1.09], [97, 1.52], [98, 2.05], [99, 2.69], [100, 3.55], [60, 0], [65, 0], [70, 0], [75, 0], [80, 0]].map(([k, b]) => yp(k, b, b + 0.05));
  assert.equal(quotesAlive(ko, 96.08), true);
});

test('nextEarnings: New York date of the next report, estimated flag, null when past or absent', () => {
  const ts = (iso) => Date.parse(iso) / 1000;
  // JNJ on Dec 10 2026: confirmed Jan 26 before the open
  assert.deepEqual(nextEarnings({ earningsTimestampStart: ts('2027-01-26T13:30:00Z'), isEarningsDateEstimate: false }, '2026-12-10'), { date: '2027-01-26', est: false });
  // KO: Yahoo's estimate
  assert.deepEqual(nextEarnings({ earningsTimestampStart: ts('2027-02-09T13:30:00Z'), isEarningsDateEstimate: true }, '2026-12-10'), { date: '2027-02-09', est: true });
  // 00:30 UTC is 7:30 PM the evening before in New York
  assert.equal(nextEarnings({ earningsTimestampStart: ts('2027-01-27T00:30:00Z') }, '2026-12-10').date, '2027-01-26');
  assert.equal(nextEarnings({ earningsTimestampStart: ts('2026-10-27T12:30:00Z') }, '2026-12-10'), null);
  assert.equal(nextEarnings({}, '2026-12-10'), null); // ETFs have none
});

test('validatePutsData: nextEarnings may be absent, null or {date, est}; anything else fails', () => {
  const feed = (ne) => ({ generated: '2026-12-09T21:00:00Z', rate: 0.04, tickers: { KO: { price: 70, asOf: '2026-12-09T21:00:00Z', divYield: 0.029, nextExDiv: null, ...(ne === undefined ? {} : { nextEarnings: ne }), expiries: [] } } });
  assert.equal(validatePutsData(feed(undefined)), true);
  assert.equal(validatePutsData(feed(null)), true);
  assert.equal(validatePutsData(feed({ date: '2027-02-09', est: true })), true);
  assert.equal(validatePutsData(feed({ date: 'Feb 9', est: true })), false);
  assert.equal(validatePutsData(feed({ date: '2027-02-09' })), false);
});

test('validatePutsData: name may be absent or a string', () => {
  const feed = (name) => ({ generated: '2026-12-09T21:00:00Z', rate: 0.04, tickers: { NVDA: { price: 180, asOf: '2026-12-09T21:00:00Z', divYield: 0, nextExDiv: null, ...(name === undefined ? {} : { name }), expiries: [] } } });
  assert.equal(validatePutsData(feed(undefined)), true);
  assert.equal(validatePutsData(feed('NVIDIA')), true);
  assert.equal(validatePutsData(feed(42)), false);
});

test('trimCalls keeps calls 95%-200% of the price with a bid, as rows sorted by strike', () => {
  const c = (strike, bid) => ({ strike, bid, ask: bid + 0.1, openInterest: 3, volume: 1, impliedVolatility: 0.31234 });
  assert.deepEqual(trimCalls([c(210, 0.05), c(94, 7), c(150, 0.4), c(95, 6), c(200, 0.1), c(120, 0)], 100),
    [[95, 6, 6.1, 3, 1, 0.3123], [150, 0.4, 0.5, 3, 1, 0.3123], [200, 0.1, 0.2, 3, 1, 0.3123]]);
});

test('quotesAlive works on calls: the 95%-105% band must be at least half bid', () => {
  const c = (strike, bid) => ({ strike, bid });
  assert.equal(quotesAlive([c(95, 6), c(100, 3), c(105, 0), c(150, 0)], 100), true);
  assert.equal(quotesAlive([c(95, 0), c(100, 0), c(105, 1)], 100), false);
});

test('validateCallsData: like puts, with calls per expiry', () => {
  const tk = (exp) => ({ price: 70, asOf: '2026-12-09T21:00:00Z', divYield: 0.03, nextExDiv: null, expiries: [exp] });
  const feed = (exp) => ({ generated: '2026-12-09T21:00:00Z', rate: 0.04, tickers: { KO: tk(exp) } });
  assert.equal(validateCallsData(feed({ date: '2027-01-08', calls: [[75, 0.5, 0.6, 1, 1, 0.2]] })), true);
  assert.equal(validateCallsData(feed({ date: '2027-01-08', puts: [[75, 0.5, 0.6, 1, 1, 0.2]] })), false);
  assert.equal(validateCallsData(feed({ date: '2027-01-08', calls: [[75, 0.5]] })), false);
  assert.equal(validatePutsData(feed({ date: '2027-01-08', calls: [[75, 0.5, 0.6, 1, 1, 0.2]] })), false);
});
