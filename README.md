# paycheck-to-passive-data

Public data pipeline for the Paycheck to Passive **Earnings Hub** tool.

A scheduled GitHub Action fetches upcoming earnings for the companies in
`watchlist.js` and commits `earnings.json`, which the Earnings Hub tool fetches
at load via raw.githubusercontent.

## Data source

Default is **Nasdaq's keyless earnings calendar** — no account, no API key, no
setup. The daily Action just runs. If Nasdaq ever gets unreliable, switch to
**Finnhub** without any code changes:

1. Create a free Finnhub API key at https://finnhub.io.
2. Repo → Settings → Secrets and variables → Actions → add `FINNHUB_API_KEY`.
3. In `.github/workflows/earnings.yml`, set `EARNINGS_SOURCE: finnhub`.

If the fetch fails, the pipeline keeps the last-good `earnings.json` (it never
overwrites with junk), and if the data goes stale the tool shows badged sample
data instead of anything wrong.

## Dividends

The same Action also writes `dividends.json`: every US exchange-listed stock, ETF and
preferred (NYSE, Nasdaq, NYSE Arca, Cboe, NYSE American) with an ex-dividend date from
30 days ago through 30 days ahead. Past rows have already gone ex; future rows show up
once declared, so later days are sparser (most are announced 2–4 weeks ahead). USD only; OTC and foreign lines are left out.

It also carries `declared`: every dividend declared in the last 14 days, whatever its
ex-date (the site's weekly Raise Report reads it). If that one query fails, the file is
still written without `declared`.

Source is **Polygon.io's free tier** (Nasdaq's dividend calendar only covers
Nasdaq-listed securities). One-time setup:

1. Create a free account at https://polygon.io and copy your API key.
2. Repo → Settings → Secrets and variables → Actions → New repository secret →
   name `POLYGON_API_KEY`, value = the key.

A run takes about 7 minutes (the free tier allows 5 requests/minute). If it fails,
`dividends.json` keeps its last-good contents, earnings still update, and the run
shows red.

## RSI prices

A separate workflow (`rsi.yml`, each weekday at 22:30 UTC, after the US close) writes
`rsi.json` for the site's **RSI Dip Scanner**: the last 400 trading days of daily closes
(`c`, split-adjusted) and dividend-adjusted closes (`a`) for the site's well-known dividend
payers (`PAYERS` in `rsi-tickers.js`) and 20 popular leveraged ETFs (`LEVERAGED`). The page
computes RSI itself. Dates come from SPY's trading days; each ticker is aligned to them from
its `start` index.

Source is **Yahoo Finance's keyless chart endpoint** (no account or key; unofficial). A ticker
that fails is left out; if SPY or TQQQ fails, or more than 10% of tickers do, the run fails red
(GitHub emails the repo owner), `rsi.json` keeps its last-good contents, and the site page says
the data is unavailable once it's more than 4 days old. To pause it without touching earnings:
`gh workflow disable rsi`.

`PAYERS` is a copy of `POPULAR` in the site repo (`src/lib/dividends.js`): when a payer is
added there, add it here too (the page shows "no data" for it until then).

## Put chains

A third workflow (`puts.yml`, each weekday at 19:30 UTC, mid-session, and 21:15 UTC, after the
US close; GitHub often starts scheduled runs hours late, so there are two) writes `puts.json` for the site's **Cash-Secured Put Planner**:
for each ticker in `PUT_TICKERS` (`puts-tickers.js`: the `PAYERS` list plus `TOP_OPTIONS`, the
stocks and ETFs with the most-traded options), its name, the price, quote time (`asOf`), dividend yield, next ex-dividend
date (`nextExDiv`: declared from `dividends.json` when there is one, else estimated from Yahoo's
dividend history, `est: true`), the next earnings date (`nextEarnings`: `{date, est}` from the
options quote, New York date; `null` for ETFs), and puts at the expiries nearest 7, 14, 30, 45, 60 and 90 days. Each put
is `[strike, bid, ask, openInterest, volume, yahooIV]`, strikes 50%-105% of the price with a bid.
`rate` is the 13-week T-bill yield (^IRX), 4% if it can't be read. The page does the math.

The same run writes `calls.json` for the site's **Covered Call Planner**, from the same Yahoo
responses (no extra requests): the same tickers and ticker fields, with `calls` in place of
`puts` per expiry, strikes 95%-200% of the price with a bid (200% reaches the ~10%-called strike
at 90 days up to ~130% implied volatility).

Source is **Yahoo Finance's options endpoint** (no account or key; unofficial; needs a cookie and
crumb, which `fetch-puts.js` gets each run). Puts and calls are judged separately. A ticker
whose puts (or calls) near the money look wiped is left out of that side's file only; one that
errors is left out of both. Each file is checked on its own: if more than 10% of tickers fail on
a side, or it fails validation, that file keeps its last-good contents, the other file is still
written and committed, and the run turns red (GitHub emails the repo owner). If the crumb can't
be had, neither file changes. Quotes stay intact after the close and into the evening (checked
Dec 9-10 2026) but can be wiped by early morning (Dec 16 2026, 04:30 ET). A run that finds every
ticker wiped outside the regular session (Mon-Fri 9:30-16:00 New York) writes nothing and stays
green; the same during the session turns red. Market holidays aren't known, so the midday run
goes red on one.

Rollback: `gh workflow disable puts` (stops both files), then revert the bad `Update puts` or
`Update calls` commit through a PR (they are separate commits, so one side can be rolled back
alone); the page shows the previous file and its date. `gh workflow enable puts` to resume.

## Develop
- `npm test` — unit tests for the transform and both source adapters.
- `npm run fetch` — fetch live data locally (keyless Nasdaq by default).
- `EARNINGS_SOURCE=finnhub FINNHUB_API_KEY=xxx npm run fetch` — via Finnhub.
- `POLYGON_API_KEY=xxx npm run fetch:dividends` — fetch dividends locally.
- `npm run fetch:rsi` — fetch RSI prices locally (keyless, about a minute).

Edit the watched companies in `watchlist.js`.
