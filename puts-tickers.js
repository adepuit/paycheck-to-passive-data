// Tickers for puts.json: the dividend payers, plus the stocks and ETFs with the most-traded
// options that aren't on that list. Each maps to the short name the site shows.
import { PAYERS } from './rsi-tickers.js';

export const TOP_OPTIONS = {
  NVDA: 'NVIDIA',
  TSLA: 'Tesla',
  AMZN: 'Amazon',
  META: 'Meta Platforms',
  GOOGL: 'Alphabet',
  AMD: 'AMD',
  NFLX: 'Netflix',
  PLTR: 'Palantir',
  ORCL: 'Oracle',
  CRM: 'Salesforce',
  MU: 'Micron',
  INTC: 'Intel',
  UBER: 'Uber',
  DIS: 'Disney',
  BA: 'Boeing',
  PYPL: 'PayPal',
  COIN: 'Coinbase',
  HOOD: 'Robinhood',
  SOFI: 'SoFi',
  MSTR: 'Strategy',
  IWM: 'iShares Russell 2000 ETF',
  DIA: 'SPDR Dow Jones ETF',
  SMH: 'VanEck Semiconductor ETF',
  GLD: 'SPDR Gold Shares',
};

export const PUT_TICKERS = { ...PAYERS, ...TOP_OPTIONS };
