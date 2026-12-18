// Tickers for puts.json: the dividend payers, plus the stocks and ETFs with the most-traded
// options that aren't on that list, plus the popular leveraged ETFs. Each maps to the short name the site shows.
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

// Leveraged ETFs with active option chains: 3x index funds and 2x single-stock funds. Checked
// Dec 18 2026; CONL, MSTU, AMZU, MSFU and TECL were left out for thin or dead chains.
export const LEVERAGED = {
  TQQQ: 'ProShares UltraPro QQQ (3x)',
  SOXL: 'Direxion Semiconductor Bull 3x',
  UPRO: 'ProShares UltraPro S&P 500 (3x)',
  SPXL: 'Direxion S&P 500 Bull 3x',
  TNA: 'Direxion Small Cap Bull 3x',
  NVDL: 'GraniteShares 2x Long NVDA',
  TSLL: 'Direxion TSLA Bull 2x',
  GGLL: 'Direxion GOOGL Bull 2x',
  MULL: 'GraniteShares 2x Long MU',
  AMDL: 'GraniteShares 2x Long AMD',
  PLTU: 'Direxion PLTR Bull 2x',
  METU: 'Direxion META Bull 2x',
  AAPU: 'Direxion AAPL Bull 2x',
};

export const PUT_TICKERS = { ...PAYERS, ...TOP_OPTIONS, ...LEVERAGED };
