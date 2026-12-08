// Daily closes for the site's RSI Dip Scanner (rsi.json). Pure helpers; fetch-rsi.js does the I/O.

const ET_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

// A Yahoo chart response (/v8/finance/chart/<T>?interval=1d) -> { dates, close, adjclose, name }.
// Dates are the trading day in New York. Missing closes stay null (never dropped), so the
// three arrays stay aligned.
export function parseChart(body) {
  if (body && body.chart && body.chart.error) throw new Error(body.chart.error.description || 'Yahoo error');
  const r = body && body.chart && body.chart.result && body.chart.result[0];
  if (!r || !Array.isArray(r.timestamp)) throw new Error('Unexpected Yahoo response shape');
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const nul = (v) => (v == null ? null : v);
  const close = r.timestamp.map((_, i) => nul(q.close && q.close[i]));
  const adj = r.indicators.adjclose && r.indicators.adjclose[0] && r.indicators.adjclose[0].adjclose;
  return {
    dates: r.timestamp.map((t) => ET_DATE.format(new Date(t * 1000))),
    close,
    adjclose: adj ? r.timestamp.map((_, i) => nul(adj[i])) : close.slice(),
    name: (r.meta && (r.meta.shortName || r.meta.longName)) || '',
  };
}

// 6 significant digits: cents on prices up to $9,999, and no float noise (105.63999938964844 -> 105.64).
export function roundPrice(v) {
  return v == null || !isFinite(v) ? null : Number(v.toPrecision(6));
}

// series: { TICKER: parseChart output }. The file's date axis is SPY's last `windowDays`
// trading days. Each ticker is aligned to it from `start`, the first axis day on or after
// the ticker's first bar (a newer fund starts later); an axis day the ticker has no bar for
// is null. A ticker with no bar inside the window is left out.
export function toRsiData(series, groups, generated, windowDays = 400) {
  if (!series.SPY) throw new Error('SPY missing');
  const dates = series.SPY.dates.slice(-windowDays);
  const tickers = {};
  for (const [sym, s] of Object.entries(series)) {
    if (!s.dates.length) continue;
    const at = new Map(s.dates.map((d, i) => [d, i]));
    const start = dates.findIndex((d) => d >= s.dates[0]);
    if (start < 0 || !dates.slice(start).some((d) => at.has(d))) continue;
    const pick = (arr) => dates.slice(start).map((d) => (at.has(d) ? roundPrice(arr[at.get(d)]) : null));
    tickers[sym] = { name: s.name, start, c: pick(s.close), a: pick(s.adjclose) };
  }
  return { generated, dates, groups, tickers };
}

export function validateRsiData(d) {
  if (!d || typeof d !== 'object' || typeof d.generated !== 'string') return false;
  if (!Array.isArray(d.dates) || !d.dates.length || !d.dates.every((x) => typeof x === 'string')) return false;
  if (!d.groups || !Array.isArray(d.groups.payers) || !Array.isArray(d.groups.leveraged)) return false;
  if (!d.tickers || typeof d.tickers !== 'object' || !Object.keys(d.tickers).length) return false;
  return Object.values(d.tickers).every((t) => t && Number.isInteger(t.start) && t.start >= 0
    && Array.isArray(t.c) && Array.isArray(t.a) && t.c.length === t.a.length
    && t.start + t.c.length <= d.dates.length);
}
