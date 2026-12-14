import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PAYERS, LEVERAGED, yahooSymbol } from './rsi-tickers.js';
import { parseChart, toRsiData, validateRsiData } from './rsi.js';

// Yahoo's keyless chart endpoint is unofficial: if it starts refusing, this fails red and
// the last-good rsi.json stays (see README).
const GAP_MS = 400;
const ATTEMPTS = 3;
const RETRY_WAIT_MS = 5000;
const TIMEOUT_MS = 15000;
const MIN_BARS = 30;
const MAX_FAIL_SHARE = 0.10;
const REQUIRED = ['SPY', 'TQQQ']; // SPY is the date axis; TQQQ stands in for the leveraged list
const WINDOW = 400;
const OUT = new URL('./rsi.json', import.meta.url);

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getSeries(t, fetchImpl, sleep) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(t))}?range=2y&interval=1d`;
  let last = 'network error';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let res = null;
    try {
      res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      res = null;
    }
    if (res && res.ok) {
      const s = parseChart(await res.json());
      const bars = s.close.filter((v) => v != null).length;
      if (bars < MIN_BARS) throw new Error(`${t}: only ${bars} bars`);
      return s;
    }
    if (res && res.status !== 429 && res.status < 500) throw new Error(`Yahoo ${res.status} for ${t}`);
    last = res ? String(res.status) : 'network error';
    if (attempt < ATTEMPTS) await sleep(RETRY_WAIT_MS * attempt);
  }
  throw new Error(`Yahoo ${last} for ${t}`);
}

// Fetches every ticker in turn. A ticker that fails is dropped (and logged); the whole run
// fails if a required ticker fails or more than 10% do, so a mostly-broken run never
// replaces a good file.
export async function fetchAllSeries(tickers, { fetchImpl = fetch, sleep = defaultSleep } = {}) {
  const series = {};
  const failed = [];
  for (let i = 0; i < tickers.length; i++) {
    const t = tickers[i];
    if (i > 0) await sleep(GAP_MS);
    try {
      series[t] = await getSeries(t, fetchImpl, sleep);
    } catch (err) {
      console.warn(t, err.message);
      failed.push(t);
    }
  }
  const req = REQUIRED.find((t) => tickers.includes(t) && failed.includes(t));
  if (req) throw new Error(`Required ticker failed: ${req}`);
  if (failed.length / tickers.length > MAX_FAIL_SHARE) throw new Error(`${failed.length} of ${tickers.length} tickers failed`);
  return { series, failed };
}

async function main() {
  const tickers = ['SPY', ...Object.keys(PAYERS).filter((t) => t !== 'SPY'), ...LEVERAGED];
  const { series, failed } = await fetchAllSeries(tickers);
  const d = toRsiData(series, { payers: Object.keys(PAYERS), leveraged: LEVERAGED }, new Date().toISOString(), WINDOW);
  if (!validateRsiData(d)) throw new Error('rsi.json failed validation; not written');
  writeFileSync(OUT, JSON.stringify(d));
  console.log(`wrote rsi.json: ${Object.keys(d.tickers).length} tickers, failed: [${failed.join(', ')}]`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
