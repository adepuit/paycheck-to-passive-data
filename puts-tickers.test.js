import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PUT_TICKERS, TOP_OPTIONS, LEVERAGED } from './puts-tickers.js';
import { PAYERS } from './rsi-tickers.js';

test('PUT_TICKERS: every dividend payer plus the most-traded option names, each with a name', () => {
  for (const t of Object.keys(PAYERS)) assert.equal(PUT_TICKERS[t], PAYERS[t], t);
  for (const t of ['NVDA', 'TSLA', 'AMZN', 'META', 'GOOGL', 'AMD', 'IWM']) assert.ok(PUT_TICKERS[t], t);
  for (const t of Object.keys(TOP_OPTIONS)) assert.equal(PAYERS[t], undefined, `${t} is already a payer`);
  for (const [t, n] of Object.entries(PUT_TICKERS)) assert.ok(/^[A-Z.]{1,5}$/.test(t) && typeof n === 'string' && n.length > 1, t);
});

test('PUT_TICKERS: includes the leveraged ETFs, none clashing with another group', () => {
  for (const t of ['TQQQ', 'SOXL', 'GGLL', 'MULL']) assert.equal(PUT_TICKERS[t], LEVERAGED[t], t);
  for (const t of Object.keys(LEVERAGED)) assert.ok(!PAYERS[t] && !TOP_OPTIONS[t], `${t} is in another group`);
});
