import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickExpiries, trimPuts, quotesAlive } from './puts.js';

const day = (iso) => Date.parse(iso + 'T00:00:00Z') / 1000; // Yahoo epochs are 00:00 UTC of the date

test('pickExpiries: nearest to each target, deduped, sorted, skips today', () => {
  const now = Date.parse('2026-12-09T20:00:00Z');
  const exps = ['2026-12-09', '2026-12-11', '2026-12-18', '2026-12-24', '2027-01-08', '2027-01-15', '2027-03-19', '2027-06-18'].map(day);
  // targets: Dec 16 (7d) -> Dec 18; Dec 23 (14d) -> Dec 24; Jan 8 (30d) -> Jan 8; Mar 9 (90d) -> Mar 19
  assert.deepEqual(pickExpiries(exps, now), ['2026-12-18', '2026-12-24', '2027-01-08', '2027-03-19'].map(day));
});

test('pickExpiries: monthly-only chain dedupes to fewer expiries', () => {
  const now = Date.parse('2026-12-09T20:00:00Z');
  const exps = ['2026-12-18', '2027-01-15', '2027-02-19', '2027-03-19'].map(day);
  // 7d and 14d both nearest Dec 18; 30d -> Jan 15; 90d -> Mar 19
  assert.deepEqual(pickExpiries(exps, now), ['2026-12-18', '2027-01-15', '2027-03-19'].map(day));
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
