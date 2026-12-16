import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchAll, sideOk, writeFeeds, runFetch, marketOpen } from './fetch-puts.js';

const NOW = Date.parse('2026-12-09T20:00:00Z');
const day = (iso) => Date.parse(iso + 'T00:00:00Z') / 1000;
const EXPS = ['2026-12-18', '2026-12-24', '2027-01-15', '2027-03-19'].map(day);
const yp = (strike, bid) => ({ strike, bid, ask: bid + 0.1, openInterest: 5, volume: 1, impliedVolatility: 0.3 });
const yc = (strike, bid) => ({ strike, bid, ask: bid + 0.1, openInterest: 5, volume: 1, impliedVolatility: 0.3 });
const chain = (dead, deadCalls) => ({ optionChain: { result: [{
  quote: { regularMarketPrice: 100, regularMarketTime: NOW / 1000, dividendYield: 2.5, earningsTimestampStart: day('2027-01-26') + 48600, isEarningsDateEstimate: false },
  expirationDates: EXPS, options: [{
    puts: [yp(90, dead ? 0 : 1), yp(95, dead ? 0 : 2), yp(100, dead ? 0 : 3)],
    calls: [yc(100, dead || deadCalls ? 0 : 3), yc(105, dead || deadCalls ? 0 : 2), yc(150, dead || deadCalls ? 0 : 0.2)] }] }] } });
const divs = { chart: { result: [{ events: { dividends: {
  a: { date: day('2026-06-15'), amount: 0.5 }, b: { date: day('2026-09-15'), amount: 0.5 } } } }] } };
const irx = { chart: { result: [{ indicators: { quote: [{ close: [4.2, 4.31] }] } }] } };
const res = (status, body, cookies = []) => ({ ok: status < 300, status, json: async () => body, text: async () => body,
  headers: { getSetCookie: () => cookies } });

function stub({ dead = [], deadCalls = [], bad = [], crumbExpiresAfter = Infinity, deadDates = [] } = {}) {
  const calls = { crumb: 0, options: 0 };
  const fetchImpl = async (url) => {
    if (url.startsWith('https://fc.yahoo.com')) return res(404, '', ['A3=d; path=/']);
    if (url.includes('/getcrumb')) { calls.crumb++; return res(200, 'CR' + calls.crumb); }
    if (url.includes('/chart/%5EIRX')) return res(200, irx);
    if (url.includes('/chart/')) return res(200, divs);
    const t = decodeURIComponent(url.split('/options/')[1].split('?')[0]);
    calls.options++;
    if (calls.options > crumbExpiresAfter && url.includes('crumb=CR1')) return res(401, {});
    if (bad.includes(t)) return res(404, {});
    const date = Number(new URL(url).searchParams.get('date'));
    return res(200, chain(dead.includes(t) || deadDates.includes(date), deadCalls.includes(t)));
  };
  return { fetchImpl, calls };
}
const opts = (s) => ({ fetchImpl: s.fetchImpl, sleep: async () => {}, now: NOW, declared: [] });
const TEN = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

test('fetchAll: builds ticker entries with 4 expiries, yield, ex-div and rate', async () => {
  const r = await fetchAll(['KO'], opts(stub()));
  const ko = r.puts.tickers.KO;
  assert.equal(ko.price, 100);
  assert.equal(ko.divYield, 0.025);
  assert.equal(ko.expiries.length, 4);
  assert.deepEqual(ko.expiries[0].puts.map((p) => p[0]), [90, 95, 100]);
  assert.equal(ko.nextExDiv.est, true);
  assert.deepEqual(ko.nextEarnings, { date: '2027-01-26', est: false });
  assert.equal(r.rate, 0.0431);
});

test('fetchAll: dead quotes and bad tickers are left out of both sides; the 10% rule is sideOk', async () => {
  const r = await fetchAll(TEN, opts(stub({ dead: ['A'], bad: ['B'] })));
  assert.deepEqual(r.puts.failed, ['A', 'B']);
  assert.deepEqual(r.calls.failed, ['A', 'B']);
  assert.equal('A' in r.puts.tickers, false);
  assert.equal(r.puts.tickers.C.expiries.length, 4);
  assert.equal(sideOk(r.puts.failed, TEN.length), false); // 2 of 10 > 10%
  assert.equal(sideOk(['A'], TEN.length), true);           // 1 of 10 = 10%
});

test('fetchAll: a 401 refreshes the crumb once and retries', async () => {
  const s = stub({ crumbExpiresAfter: 3 });
  const r = await fetchAll(['KO', 'PG'], opts(s));
  assert.deepEqual(Object.keys(r.puts.tickers), ['KO', 'PG']);
  assert.equal(s.calls.crumb, 2);
});

test('fetchAll: rate falls back to 4% when ^IRX fails', async () => {
  const s = stub();
  const f = async (url, o) => url.includes('%5EIRX') ? res(500, {}) : s.fetchImpl(url, o);
  assert.equal((await fetchAll(['KO'], { ...opts(s), fetchImpl: f })).rate, 0.04);
});

test('fetchAll: a thin expiry with no live bids near the money does not drop the ticker', async () => {
  const r = await fetchAll(['CSCO'], opts(stub({ deadDates: [EXPS[2]] })));
  assert.deepEqual(r.puts.failed, []);
  assert.equal(r.puts.tickers.CSCO.expiries.length, 4);
  assert.deepEqual(r.puts.tickers.CSCO.expiries[2].puts, []); // nothing bid in that expiry
});

test('fetchAll: names from the ticker list go into the feed', async () => {
  const r = await fetchAll(['KO'], { ...opts(stub()), names: { KO: 'Coca-Cola' } });
  assert.equal(r.puts.tickers.KO.name, 'Coca-Cola');
  assert.equal(r.calls.tickers.KO.name, 'Coca-Cola');
  assert.equal((await fetchAll(['KO'], opts(stub()))).puts.tickers.KO.name, undefined);
});

test('fetchAll: calls are kept per expiry beside puts, with the same ticker fields', async () => {
  const r = await fetchAll(['KO'], opts(stub()));
  const p = r.puts.tickers.KO, c = r.calls.tickers.KO;
  assert.equal(c.expiries.length, 4);
  assert.deepEqual(c.expiries[0].calls.map((x) => x[0]), [100, 105, 150]);
  assert.equal('puts' in c.expiries[0], false);
  assert.equal('calls' in p.expiries[0], false);
  for (const k of ['price', 'asOf', 'divYield', 'nextExDiv', 'nextEarnings']) assert.deepEqual(c[k], p[k], k);
});

test('fetchAll: dead calls drop a ticker from calls only', async () => {
  const r = await fetchAll(TEN, opts(stub({ deadCalls: ['B'] })));
  assert.ok(r.puts.tickers.B);
  assert.equal(r.calls.tickers.B, undefined);
  assert.deepEqual(r.calls.failed, ['B']);
  assert.deepEqual(r.puts.failed, []);
});

test('writeFeeds: each passing side is written; a failing side is reported and not written', () => {
  const entry = (key) => ({ price: 100, asOf: '2026-12-09T20:00:00Z', divYield: 0.025, nextExDiv: null, expiries: [{ date: '2026-12-18', [key]: [[100, 1, 1.1, 5, 1, 0.3]] }] });
  const written = {};
  const write = (name, d) => { written[name] = d; };
  const bad = writeFeeds({ rate: 0.04, puts: { tickers: { KO: entry('puts') }, failed: [] }, calls: { tickers: {}, failed: ['KO'] } }, 1,
    { write, generated: '2026-12-09T21:00:00Z' });
  assert.deepEqual(Object.keys(written), ['puts.json']);
  assert.equal(written['puts.json'].tickers.KO.price, 100);
  assert.deepEqual(bad, ['calls']);
  const w2 = {};
  assert.deepEqual(writeFeeds({ rate: 0.04, puts: { tickers: { KO: entry('puts') }, failed: [] }, calls: { tickers: { KO: entry('calls') }, failed: [] } }, 1,
    { write: (n, d) => { w2[n] = d; }, generated: '2026-12-09T21:00:00Z' }), []);
  assert.deepEqual(Object.keys(w2).sort(), ['calls.json', 'puts.json']);
});

test('runFetch: a failing side gives exit code 1 and still writes the other file', async () => {
  const written = [];
  const fake = async () => ({ rate: 0.04, puts: { tickers: { KO: { price: 100, asOf: '2026-12-09T20:00:00Z', divYield: 0, nextExDiv: null, expiries: [] } }, failed: [] }, calls: { tickers: {}, failed: ['KO'] } });
  assert.equal(await runFetch({ fetchAll: fake, tickers: ['KO'], write: (n) => written.push(n), log: () => {} }), 1);
  assert.deepEqual(written, ['puts.json']);
});

test('fetchAll: asks Yahoo for a class share with a dash and keys it with the dot', async () => {
  const s = stub();
  const asked = [];
  const r = await fetchAll(['BF.B'], { ...opts(s), fetchImpl: async (url) => { asked.push(url); return s.fetchImpl(url); } });
  assert.ok(asked.some((u) => u.includes('/options/BF-B')) && asked.some((u) => u.includes('/chart/BF-B')));
  assert.ok(r.puts.tickers['BF.B'] && r.calls.tickers['BF.B']);
});

test('fetchAll: tickers with dead quotes on every expiry are listed in dead', async () => {
  const r = await fetchAll(TEN, opts(stub({ dead: ['A'], bad: ['B'] })));
  assert.deepEqual(r.dead, ['A']);
});

test('marketOpen: weekday regular session in New York only', () => {
  assert.equal(marketOpen(new Date('2026-12-16T09:30:00Z')), false); // Wed 4:30 ET
  assert.equal(marketOpen(new Date('2026-12-16T14:30:00Z')), true);  // Wed 9:30 ET
  assert.equal(marketOpen(new Date('2026-12-16T20:59:00Z')), true);  // Wed 15:59 ET
  assert.equal(marketOpen(new Date('2026-12-16T21:00:00Z')), false); // Wed 16:00 ET
  assert.equal(marketOpen(new Date('2026-07-15T13:30:00Z')), true);  // summer 9:30 EDT
  assert.equal(marketOpen(new Date('2026-12-19T15:00:00Z')), false); // Saturday
});

const allDead = async () => ({ rate: 0.04, dead: ['KO'], puts: { tickers: {}, failed: ['KO'] }, calls: { tickers: {}, failed: ['KO'] } });

test('runFetch: every ticker dead outside market hours is a closed market: exit 0, nothing written', async () => {
  const written = [], logs = [];
  const code = await runFetch({ fetchAll: allDead, tickers: ['KO'], write: (n) => written.push(n), log: (m) => logs.push(m), now: () => new Date('2026-12-16T09:30:00Z') });
  assert.equal(code, 0);
  assert.deepEqual(written, []);
  assert.ok(logs.some((m) => /market closed/.test(m)));
});

test('runFetch: every ticker dead during market hours still fails red', async () => {
  const code = await runFetch({ fetchAll: allDead, tickers: ['KO'], write: () => {}, log: () => {}, now: () => new Date('2026-12-16T15:00:00Z') });
  assert.equal(code, 1);
});
