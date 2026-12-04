import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChart } from './rsi.js';
import { PAYERS, LEVERAGED } from './rsi-tickers.js';

const chart = (ts, close, adj, meta = { shortName: 'Direxion Daily Semiconductor Bull 3X Shares' }) => ({
  chart: { result: [{ meta, timestamp: ts, indicators: { quote: [{ close }], adjclose: [{ adjclose: adj }] } }], error: null },
});
// 2026-12-01, -02, -03 at 14:30 UTC (market-open stamps Yahoo uses). Checked:
// new Date(1796135400 * 1000).toISOString() === '2026-12-01T14:30:00.000Z'
const T1 = 1796135400, T2 = T1 + 86400, T3 = T2 + 86400;

test('parseChart maps timestamps to ET dates and keeps close/adjclose aligned, null as null', () => {
  const s = parseChart(chart([T1, T2, T3], [10, null, 12.5], [9.9, null, 12.4]));
  assert.deepEqual(s.dates, ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(s.close, [10, null, 12.5]);
  assert.deepEqual(s.adjclose, [9.9, null, 12.4]);
  assert.equal(s.name, 'Direxion Daily Semiconductor Bull 3X Shares');
});

test('parseChart falls back to close when adjclose is missing, and throws on an error body', () => {
  const body = chart([T1], [10], null);
  delete body.chart.result[0].indicators.adjclose;
  assert.deepEqual(parseChart(body).adjclose, [10]);
  assert.throws(() => parseChart({ chart: { result: null, error: { description: 'No data found' } } }), /No data found/);
  assert.throws(() => parseChart({}), /Unexpected/);
});

test('ticker lists: 96 payers incl. BNL and SPY, 20 leveraged, no overlap', () => {
  assert.equal(Object.keys(PAYERS).length, 96);
  assert.ok(PAYERS.BNL && PAYERS.SPY);
  assert.equal(LEVERAGED.length, 20);
  assert.ok(LEVERAGED.every((t) => !PAYERS[t]));
});
