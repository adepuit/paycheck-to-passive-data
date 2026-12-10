import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickExpiries } from './puts.js';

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
