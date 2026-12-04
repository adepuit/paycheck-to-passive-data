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
