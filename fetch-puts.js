import { yahooSymbol } from './rsi-tickers.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PUT_TICKERS } from './puts-tickers.js';
import { pickExpiries, trimPuts, trimCalls, quotesAlive, nextExDiv, nextEarnings, validatePutsData, validateCallsData } from './puts.js';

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
const DEAD = 'dead quotes on every expiry';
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
  const sym = encodeURIComponent(yahooSymbol(t));
  const base = (await getJson(`/v7/finance/options/${sym}`, true)).optionChain?.result?.[0];
  const q = base?.quote;
  if (!q || !(q.regularMarketPrice > 0)) throw new Error('no quote');
  const price = q.regularMarketPrice;
  // A wiped market (holiday, quotes cleared) kills every expiry at once; a thin chain can have
  // one expiry with no strikes or bids near the money (CSCO, NOBL on Dec 10 2026). So the ticker
  // fails only when no expiry has live quotes; a dead expiry is kept with whatever is bid.
  // Puts and calls come in the same response and are judged separately: a side with no live
  // quotes on any expiry is null, and the ticker is left out of that side's file only.
  const putExp = [], callExp = [];
  let putsAlive = false, callsAlive = false;
  for (const e of pickExpiries(base.expirationDates || [], now)) {
    await sleep(GAP_MS);
    const r = (await getJson(`/v7/finance/options/${sym}?date=${e}`, true)).optionChain?.result?.[0];
    const puts = r?.options?.[0]?.puts || [];
    const calls = r?.options?.[0]?.calls || [];
    if (quotesAlive(puts, price)) putsAlive = true;
    if (quotesAlive(calls, price)) callsAlive = true;
    putExp.push({ date: isoDay(e), puts: trimPuts(puts, price) });
    callExp.push({ date: isoDay(e), calls: trimCalls(calls, price) });
  }
  if (!putExp.length) throw new Error('no expiries');
  if (!putsAlive && !callsAlive) throw new Error(DEAD);
  let history = [];
  try {
    await sleep(GAP_MS);
    const c = await getJson(`/v8/finance/chart/${sym}?range=2y&interval=1d&events=div`, false);
    history = Object.values(c.chart?.result?.[0]?.events?.dividends || {}).map((d) => ({ date: isoDay(d.date), amount: d.amount }));
  } catch (err) {
    console.warn(t, 'dividend history:', err.message);
  }
  return {
    common: {
      price,
      asOf: new Date((q.regularMarketTime || now / 1000) * 1000).toISOString(),
      divYield: Math.round(((q.dividendYield ?? 0) / 100) * 10000) / 10000,
      nextExDiv: nextExDiv(history, declared.filter((d) => d.symbol === t), new Date(now).toISOString().slice(0, 10)),
      nextEarnings: nextEarnings(q, new Date(now).toISOString().slice(0, 10)),
    },
    puts: putsAlive ? putExp : null,
    calls: callsAlive ? callExp : null,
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

// True when few enough tickers failed on a side for its file to replace the last good one.
export const sideOk = (failed, total) => failed.length / total <= MAX_FAIL_SHARE;

// Fetches every ticker in turn, into a puts side and a calls side. A ticker that fails (bad
// response, dead quotes) is left out of the side(s) it failed on and logged. Only a missing
// crumb throws; whether each side is good enough to write is sideOk's call.
export async function fetchAll(tickers, { fetchImpl = fetch, sleep = defaultSleep, now = Date.now(), declared = [], names = {} } = {}) {
  const { session, getJson } = client(fetchImpl, sleep);
  await session();
  const rate = await fetchRate(getJson);
  const puts = { tickers: {}, failed: [] };
  const calls = { tickers: {}, failed: [] };
  const dead = [];
  for (const t of tickers) {
    await sleep(GAP_MS);
    let got;
    try {
      got = await fetchTicker(t, { getJson, sleep, now, declared });
    } catch (err) {
      if (err.message === 'No Yahoo crumb') throw err;
      if (err.message === DEAD) dead.push(t);
      console.warn(t, err.message);
      puts.failed.push(t);
      calls.failed.push(t);
      continue;
    }
    for (const [side, key] of [[puts, 'puts'], [calls, 'calls']]) {
      if (!got[key]) {
        console.warn(t, `dead ${key} quotes on every expiry`);
        side.failed.push(t);
        continue;
      }
      side.tickers[t] = { ...got.common, expiries: got[key] };
      if (names[t]) side.tickers[t].name = names[t];
    }
  }
  return { rate, puts, calls, dead };
}

// True during the NYSE regular session (Mon-Fri 9:30-16:00 New York time; holidays not known).
export function marketOpen(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  const min = Number(p.hour) * 60 + Number(p.minute);
  return !['Sat', 'Sun'].includes(p.weekday) && min >= 570 && min < 960;
}

// Writes each side's file if few enough tickers failed and it validates. Returns the sides that
// were not written ('puts', 'calls'), so a broken side never blocks the other.
export function writeFeeds({ rate, puts, calls }, total, { write, generated }) {
  const bad = [];
  for (const [name, side, validate] of [['puts.json', puts, validatePutsData], ['calls.json', calls, validateCallsData]]) {
    const d = { generated, rate, tickers: side.tickers };
    if (sideOk(side.failed, total) && validate(d)) write(name, d);
    else bad.push(name.replace('.json', ''));
  }
  return bad;
}

// One run: fetch, write what passes, log. Returns the exit code: 1 when either side wasn't written.
// Every ticker dead outside the regular session means Yahoo has wiped quotes for the night (a
// scheduled run GitHub started hours late, Dec 16 2026): nothing is written and the run stays
// green. The same during the session is a real breakage and goes red.
export async function runFetch({ fetchAll, tickers, write, log = console.log, declared = [], names = {}, now = () => new Date() }) {
  const started = Date.now();
  const r = await fetchAll(tickers, { declared, names });
  if ((r.dead || []).length === tickers.length && !marketOpen(now())) {
    log(`market closed: quotes wiped on all ${tickers.length} tickers; kept last-good puts.json and calls.json`);
    return 0;
  }
  const bad = writeFeeds(r, tickers.length, { write, generated: new Date().toISOString() });
  for (const key of ['puts', 'calls']) {
    const side = r[key];
    log(`${bad.includes(key) ? 'NOT written' : 'wrote'} ${key}.json: ${Object.keys(side.tickers).length} tickers, failed: [${side.failed.join(', ')}]`);
  }
  log(`rate ${r.rate}, ${Math.round((Date.now() - started) / 1000)} s`);
  if (bad.length) console.error('not written: ' + bad.join(', '));
  return bad.length ? 1 : 0;
}

async function main() {
  let declared = [];
  try {
    declared = JSON.parse(readFileSync(DIVIDENDS, 'utf8')).dividends || [];
  } catch (err) {
    console.warn('dividends.json:', err.message);
  }
  process.exitCode = await runFetch({
    fetchAll, tickers: Object.keys(PUT_TICKERS), declared, names: PUT_TICKERS,
    write: (name, d) => writeFileSync(new URL('./' + name, import.meta.url), JSON.stringify(d)),
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
