import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PUT_TICKERS } from './puts-tickers.js';
import { pickExpiries, trimPuts, quotesAlive, nextExDiv, nextEarnings, validatePutsData } from './puts.js';

// Yahoo's options endpoint is unofficial and needs a cookie + crumb (fc.yahoo.com sets the
// cookie, getcrumb returns the crumb). If it starts refusing, this fails red and the last-good
// puts.json stays (see README).
const GAP_MS = 150;
const ATTEMPTS = 3;
const RETRY_WAIT_MS = 5000;
const TIMEOUT_MS = 15000;
const MAX_FAIL_SHARE = 0.10;
const FALLBACK_RATE = 0.04;
const Y = 'https://query1.finance.yahoo.com';
const UA = 'Mozilla/5.0';
const OUT = new URL('./puts.json', import.meta.url);
const DIVIDENDS = new URL('./dividends.json', import.meta.url);

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isoDay = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

function client(fetchImpl, sleep) {
  let cookie = '', crumb = '', refreshed = false;

  async function session() {
    const r = await fetchImpl('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
    const c = await fetchImpl(`${Y}/v1/test/getcrumb`, { headers: { 'User-Agent': UA, Cookie: cookie }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    crumb = c.ok ? (await c.text()).trim() : '';
    if (!crumb) throw new Error('No Yahoo crumb');
  }

  // GET with retries on 429/5xx/network. withCrumb adds the crumb and cookie; a 401 there
  // refreshes the session once per run and retries.
  async function getJson(path, withCrumb) {
    let last = 'network error';
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const url = withCrumb ? `${Y}${path}${path.includes('?') ? '&' : '?'}crumb=${encodeURIComponent(crumb)}` : `${Y}${path}`;
      let res = null;
      try {
        res = await fetchImpl(url, { headers: { 'User-Agent': UA, ...(withCrumb ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch {
        res = null;
      }
      if (res && res.ok) return res.json();
      if (res && res.status === 401 && withCrumb && !refreshed) {
        refreshed = true;
        await session();
        attempt--;
        continue;
      }
      if (res && res.status !== 429 && res.status < 500) throw new Error(`Yahoo ${res.status} for ${path}`);
      last = res ? String(res.status) : 'network error';
      if (attempt < ATTEMPTS) await sleep(RETRY_WAIT_MS * attempt);
    }
    throw new Error(`Yahoo ${last} for ${path}`);
  }

  return { session, getJson };
}

async function fetchTicker(t, { getJson, sleep, now, declared }) {
  const sym = encodeURIComponent(t);
  const base = (await getJson(`/v7/finance/options/${sym}`, true)).optionChain?.result?.[0];
  const q = base?.quote;
  if (!q || !(q.regularMarketPrice > 0)) throw new Error('no quote');
  const price = q.regularMarketPrice;
  // A wiped market (holiday, quotes cleared) kills every expiry at once; a thin chain can have
  // one expiry with no strikes or bids near the money (CSCO, NOBL on Dec 10 2026). So the ticker
  // fails only when no expiry has live quotes; a dead expiry is kept with whatever is bid.
  const expiries = [];
  let alive = false;
  for (const e of pickExpiries(base.expirationDates || [], now)) {
    await sleep(GAP_MS);
    const r = (await getJson(`/v7/finance/options/${sym}?date=${e}`, true)).optionChain?.result?.[0];
    const puts = r?.options?.[0]?.puts || [];
    if (quotesAlive(puts, price)) alive = true;
    expiries.push({ date: isoDay(e), puts: trimPuts(puts, price) });
  }
  if (!expiries.length) throw new Error('no expiries');
  if (!alive) throw new Error('dead quotes on every expiry');
  let history = [];
  try {
    await sleep(GAP_MS);
    const c = await getJson(`/v8/finance/chart/${sym}?range=2y&interval=1d&events=div`, false);
    history = Object.values(c.chart?.result?.[0]?.events?.dividends || {}).map((d) => ({ date: isoDay(d.date), amount: d.amount }));
  } catch (err) {
    console.warn(t, 'dividend history:', err.message);
  }
  return {
    price,
    asOf: new Date((q.regularMarketTime || now / 1000) * 1000).toISOString(),
    divYield: Math.round(((q.dividendYield ?? 0) / 100) * 10000) / 10000,
    nextExDiv: nextExDiv(history, declared.filter((d) => d.symbol === t), new Date(now).toISOString().slice(0, 10)),
    nextEarnings: nextEarnings(q, new Date(now).toISOString().slice(0, 10)),
    expiries,
  };
}

async function fetchRate(getJson) {
  try {
    const c = await getJson('/v8/finance/chart/%5EIRX?range=5d&interval=1d', false);
    const close = (c.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((v) => v != null).at(-1);
    if (Number.isFinite(close) && close > 0) return Math.round(close * 100) / 10000;
  } catch (err) {
    console.warn('^IRX', err.message);
  }
  return FALLBACK_RATE;
}

// Fetches every ticker in turn. A ticker that fails (bad response, dead quotes) is left out and
// logged; the run fails if the crumb can't be had or more than 10% of tickers fail, so a
// mostly-broken run never replaces a good file.
export async function fetchAll(tickers, { fetchImpl = fetch, sleep = defaultSleep, now = Date.now(), declared = [], names = {} } = {}) {
  const { session, getJson } = client(fetchImpl, sleep);
  await session();
  const rate = await fetchRate(getJson);
  const out = {};
  const failed = [];
  for (const t of tickers) {
    await sleep(GAP_MS);
    try {
      out[t] = await fetchTicker(t, { getJson, sleep, now, declared });
      if (names[t]) out[t].name = names[t];
    } catch (err) {
      if (err.message === 'No Yahoo crumb') throw err;
      console.warn(t, err.message);
      failed.push(t);
    }
  }
  if (failed.length / tickers.length > MAX_FAIL_SHARE) throw new Error(`${failed.length} of ${tickers.length} tickers failed`);
  return { tickers: out, failed, rate };
}

async function main() {
  let declared = [];
  try {
    declared = JSON.parse(readFileSync(DIVIDENDS, 'utf8')).dividends || [];
  } catch (err) {
    console.warn('dividends.json:', err.message);
  }
  const started = Date.now();
  const { tickers, failed, rate } = await fetchAll(Object.keys(PUT_TICKERS), { declared, names: PUT_TICKERS });
  const d = { generated: new Date().toISOString(), rate, tickers };
  if (!validatePutsData(d)) throw new Error('puts.json failed validation; not written');
  writeFileSync(OUT, JSON.stringify(d));
  console.log(`wrote puts.json: ${Object.keys(tickers).length} tickers, failed: [${failed.join(', ')}], rate ${rate}, ${Math.round((Date.now() - started) / 1000)} s`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
