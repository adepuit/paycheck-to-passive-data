import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllSeries } from './fetch-rsi.js';

const body = (n = 40) => {
  const t0 = 1700000000;
  return { chart: { result: [{ meta: { shortName: 'X' }, timestamp: Array.from({ length: n }, (_, i) => t0 + i * 86400),
    indicators: { quote: [{ close: Array.from({ length: n }, (_, i) => 10 + i) }] } }], error: null } };
};
const ok = (b) => ({ ok: true, status: 200, json: async () => b });
const noSleep = async () => {};

test('drops failed tickers and short histories, retries 429 then succeeds', async () => {
  const calls = {};
  const fetchImpl = async (url) => {
    const t = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
    calls[t] = (calls[t] || 0) + 1;
    if (t === 'BAD') return { ok: false, status: 404 };
    if (t === 'SHORT') return ok(body(10));
    if (t === 'FLAKY' && calls[t] === 1) return { ok: false, status: 429 };
    return ok(body());
  };
  const r = await fetchAllSeries(['SPY', 'TQQQ', 'BAD', 'SHORT', 'FLAKY', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'], { fetchImpl, sleep: noSleep });
  assert.deepEqual(Object.keys(r.series).sort().includes('BAD'), false);
  assert.equal('SHORT' in r.series, false);
  assert.equal(calls.FLAKY, 2);
  assert.deepEqual(r.failed.sort(), ['BAD', 'SHORT']);
});

test('throws when more than 10% fail or SPY/TQQQ fails', async () => {
  const bad = new Set(['A', 'B', 'C']);
  const fetchImpl = async (url) => bad.has(url.split('/chart/')[1].split('?')[0]) ? { ok: false, status: 404 } : ok(body());
  await assert.rejects(fetchAllSeries(['SPY', 'TQQQ', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], { fetchImpl, sleep: noSleep }), /3 of 10/);
  const spyDown = async (url) => url.includes('/chart/SPY?') ? { ok: false, status: 500 } : ok(body());
  await assert.rejects(fetchAllSeries(['SPY', 'TQQQ', ...'ABCDEFGHIJKLMNOPQRST'.split('')], { fetchImpl: spyDown, sleep: noSleep }), /SPY/);
});

test('asks Yahoo for a class share with a dash and keys it with the dot', async () => {
  const asked = [];
  const fetchImpl = async (url) => { asked.push(url.split('/chart/')[1].split('?')[0]); return ok(body()); };
  const r = await fetchAllSeries(['SPY', 'TQQQ', 'BF.B'], { fetchImpl, sleep: noSleep });
  assert.ok(asked.includes('BF-B'));
  assert.ok('BF.B' in r.series);
});
