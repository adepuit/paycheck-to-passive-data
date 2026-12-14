import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChart, toRsiData, validateRsiData, roundPrice } from './rsi.js';
import { PAYERS, LEVERAGED, yahooSymbol } from './rsi-tickers.js';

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

const ARISTOCRATS = ('AOS ABT ABBV AFL APD ALB AMCR ADM ATO ADP BDX BRO BF.B CAH CAT CHRW CVX CB CHD CINF CTAS CLX KO CL ED DOV '
  + 'ECL EMR ERIE ES ESS EXPD XOM FDS FAST FRT BEN GD GPC HRL ITW IBM SJM JNJ KMB LIN LOW MKC MCD MDT NEE NDSN NUE PNR PEP '
  + 'PPG PG O ROP SPGI SHW SWK SYY TROW TGT GWW WMT WST').split(' '); // NOBL holdings, Dec 11 2026

test('ticker lists: 143 payers incl. BNL, SPY and all 68 Dividend Aristocrats, 20 leveraged, no overlap', () => {
  assert.equal(ARISTOCRATS.length, 68);
  for (const t of ARISTOCRATS) assert.ok(PAYERS[t], t);
  assert.equal(Object.keys(PAYERS).length, 143);
  assert.ok(PAYERS.BNL && PAYERS.SPY);
  assert.equal(LEVERAGED.length, 20);
  assert.ok(LEVERAGED.every((t) => !PAYERS[t]));
});


const ser = (dates, vals) => ({ dates, close: vals, adjclose: vals.map((v) => v == null ? null : v * 0.99), name: '' });
const D = ['2026-11-25', '2026-11-26', '2026-11-28', '2026-12-01'];

test('toRsiData aligns every ticker to SPY dates; shorter history gets start; missing day is null', () => {
  const series = {
    SPY: ser(D, [600, 601, 602, 603]),
    KO: ser(['2026-11-25', '2026-11-28', '2026-12-01'], [70, 71, 72]),   // no 11-26
    FNGU: ser(['2026-11-28', '2026-12-01'], [20, 21]),                   // starts later
  };
  const d = toRsiData(series, { payers: ['SPY', 'KO'], leveraged: ['FNGU'] }, '2026-12-01T22:00:00Z', 3);
  assert.deepEqual(d.dates, ['2026-11-26', '2026-11-28', '2026-12-01']);   // last 3 of SPY
  assert.deepEqual(d.tickers.KO, { name: '', start: 0, c: [null, 71, 72], a: [null, 70.29, 71.28] });
  assert.equal(d.tickers.FNGU.start, 1);
  assert.deepEqual(d.tickers.FNGU.c, [20, 21]);
  assert.deepEqual(d.groups, { payers: ['SPY', 'KO'], leveraged: ['FNGU'] });
  assert.equal(validateRsiData(d), true);
});

test('roundPrice keeps cents on any price and strips float noise', () => {
  assert.equal(roundPrice(105.63999938964844), 105.64);
  assert.equal(roundPrice(1444.25), 1444.25);
  assert.equal(roundPrice(2.34567891), 2.34568);
  assert.equal(roundPrice(null), null);
});

test('validateRsiData rejects wrong shapes', () => {
  const ok = { generated: 'x', dates: ['2026-12-01'], groups: { payers: [], leveraged: [] }, tickers: { SPY: { name: '', start: 0, c: [1], a: [1] } } };
  assert.equal(validateRsiData(ok), true);
  assert.equal(validateRsiData(null), false);
  assert.equal(validateRsiData({ ...ok, dates: [] }), false);
  assert.equal(validateRsiData({ ...ok, tickers: {} }), false);
  assert.equal(validateRsiData({ ...ok, tickers: { SPY: { start: 0, c: [1, 2], a: [1] } } }), false); // c/a length mismatch
  assert.equal(validateRsiData({ ...ok, tickers: { SPY: { start: 1, c: [1], a: [1] } } }), false);   // start + length > dates
});

test('yahooSymbol: a class share dot is a dash on Yahoo', () => {
  assert.equal(yahooSymbol('BF.B'), 'BF-B');
  assert.equal(yahooSymbol('KO'), 'KO');
});
