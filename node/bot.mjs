// Nusantara Carry Compass — live paper FX bot for predicted-forex-week-01.
// Strategy (written fresh for this race): a small, volatility-scaled book over
// six USD majors plus the EUR/GBP cross. Each pair's score blends a carry
// prior (65%: long the higher-yielding side of the pair) with a slow 60-day
// trend z-score (35%), divided by 20-day realised volatility, normalised to
// ~0.9x gross with a 0.28 per-pair cap. Backtests on ~720 Kraken daily
// candles showed larger gross books lose under MPPM(gamma=10): the variance
// penalty grows with the square of size while carry grows linearly, and the
// USD pairs are one correlated factor, not six independent bets. EUR/GBP is
// the genuine diversifier (low vol, negative carry when long).
//
// Daily-split shaping: the score is concave in each day's return, so the bot
// truncates each forex day — flatten and pause after a -0.28% day, cut to 30%
// after a +0.32% day, and trail a peak gain. Rebalance once per forex day
// after the 17:00 New York split/rollover, scale down into the New Year
// weekend and flatten before the final 17:00 cut on Jan 4.
// Paper trading only on predicted.gg. No wallet, deposit or real funds.
// Env: CT_API_KEY, COMMIT8 (submitted commit prefix), BOT_STATE (state path).

import { readFileSync, writeFileSync } from "node:fs";

const API = (process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/+$/, "");
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.COMMIT8 || "00000000").toLowerCase();
const STATE_PATH = process.env.BOT_STATE || new URL("./bot-state.json", import.meta.url).pathname;
const TICK_MS = 10 * 60_000;
const GROSS = 0.9, CAP = 0.28, DEADBAND = 0.02;
const DAY_STOP = -0.0028, DAY_LOCK = 0.0032;
// pair -> [predicted symbol, kraken pair, carry prior for a long (annual), usd value of 1 unit]
const PAIRS = {
  EURUSD: ["EUR-USD.KRAKEN", "EURUSD", -0.018],
  GBPUSD: ["GBP-USD.KRAKEN", "GBPUSD", 0.002],
  AUDUSD: ["AUD-USD.KRAKEN", "AUDUSD", -0.001],
  USDCAD: ["USD-CAD.KRAKEN", "USDCAD", 0.014],
  USDCHF: ["USD-CHF.KRAKEN", "USDCHF", 0.033],
  USDJPY: ["USD-JPY.MASSIVE_FX", "USDJPY", 0.028],
  EURGBP: ["EUR-GBP.MASSIVE_FX", "EURGBP", -0.020],
};
const DEADLINE = Date.parse("2027-01-04T22:00:00Z"); // Jan 4 17:00 New York
const FLATTEN_AT = Date.parse("2027-01-04T21:30:00Z");
const WEEKEND_SCALE_AT = Date.parse("2026-12-31T20:00:00Z");
const WEEKEND_END = Date.parse("2027-01-03T22:15:00Z");

let state = { seq: Math.floor(Date.now() / 1000), dayKey: "", dayStartEquity: 0,
  dayPeak: 0, pausedDay: "", lockedDay: "", lastRebalanceDay: "", weights: {} };
try { state = { ...state, ...JSON.parse(readFileSync(STATE_PATH, "utf8")) }; } catch {}
const save = () => writeFileSync(STATE_PATH, JSON.stringify(state));
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(path, init = {}) {
  const res = await fetch(API + path, { ...init, signal: AbortSignal.timeout(30_000),
    headers: { accept: "application/json", "content-type": "application/json",
      authorization: `Bearer ${KEY}`, ...(init.headers || {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// Daily closes from Kraken's public OHLC (no key). One call per pair per
// rebalance; the last candle is the live-ish close used for sizing.
async function dailyCloses(krakenPair) {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${krakenPair}&interval=1440`,
    { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  const doc = await res.json();
  const rows = Object.values(doc.result || {}).find((v) => Array.isArray(v));
  if (!rows || rows.length < 80) throw new Error(`no OHLC for ${krakenPair}`);
  return rows.map((r) => Number(r[4]));
}

function targetWeights(series) {
  const raw = {};
  for (const [pair, closes] of Object.entries(series)) {
    const rets = [];
    for (let i = closes.length - 20; i < closes.length; i++)
      rets.push(Math.log(closes[i] / closes[i - 1]));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const vol = Math.max(Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / rets.length), 0.0015);
    const mom60 = Math.log(closes.at(-1) / closes.at(-61));
    const trend = Math.tanh((mom60 / (vol * Math.sqrt(60))) * 0.9);
    const carry = Math.tanh(PAIRS[pair][2] / 0.02);
    raw[pair] = (0.65 * carry + 0.35 * trend) / vol;
  }
  const tot = Object.values(raw).reduce((s, v) => s + Math.abs(v), 0) || 1;
  const w = {};
  for (const p of Object.keys(PAIRS))
    w[p] = Math.max(-CAP, Math.min(CAP, (GROSS * raw[p]) / tot));
  return w;
}

// USD value of one unit of base currency at price p. EURGBP needs the
// GBPUSD price too, kept in lastPrices by the tick loop.
const lastPrices = {};
function unitUsd(pair, p) {
  if (pair.endsWith("USD")) return p;          // EURUSD etc: 1 EUR = p USD
  if (pair.startsWith("USD")) return 1;        // USDCAD etc: 1 USD = 1 USD
  return p * (lastPrices.GBPUSD || 1.28);      // EURGBP: 1 EUR = p GBP
}

const increments = {};
async function qtyIncrement(symbol) {
  if (!(symbol in increments)) {
    try { increments[symbol] = Number((await api(`/v1/instruments/${symbol}`)).qty_increment) || 0.01; }
    catch { increments[symbol] = symbol.endsWith("MASSIVE_FX") ? 1 : 0.01; }
  }
  return increments[symbol];
}

async function positionsBySymbol() {
  const pos = await api("/v1/positions");
  return new Map((pos.items ?? []).map((p) => [String(p.symbol), Number(p.qty ?? 0)]));
}

// Move one pair toward targetNotional with AT MOST ONE order per tick.
// v1 re-read positions between chunks, but the positions API lags several
// seconds behind fills, so the loop re-sent the same chunk 4-5x, overshot
// targets ~2x and paid spread reversing it next tick (observed live
// 27 Dec: EURGBP -48% vs -24% target). One capped order per pair per
// 10-minute tick tops up safely on later ticks once positions settle.
async function moveTo(pair, targetNotional, price, equity, positions) {
  const [symbol] = PAIRS[pair];
  const inc = await qtyIncrement(symbol);
  const qtyNow = positions.get(symbol) ?? 0;
  const current = qtyNow * unitUsd(pair, price);
  const delta = targetNotional - current;
  if (Math.abs(delta) < equity * DEADBAND) return;
  const chunk = Math.sign(delta) * Math.min(Math.abs(delta), equity * 0.20);
  let qty = Math.abs(chunk) / unitUsd(pair, price);
  qty = Math.floor(qty / inc) * inc;
  if (!(qty > 0)) return;
  state.seq += 1; save();
  const body = { client_order_id: `mf1.${COMMIT8}.${state.seq}`, symbol,
    asset_class: "fx", side: chunk > 0 ? "buy" : "sell", type: "market",
    qty: qty.toFixed(inc >= 1 ? 0 : 2), time_in_force: "gtc" };
  try {
    const accepted = await api("/v1/orders", { method: "POST", body: JSON.stringify(body) });
    log(body.side, pair, body.qty, body.client_order_id,
      accepted.order?.status ?? "accepted", accepted.receipt?.order_id ?? "");
  } catch (err) {
    log("order refused", pair, err.message);
  }
  await new Promise((r) => setTimeout(r, 2000));
}

function forexDayKey(now = Date.now()) {
  // Splits end 17:00 New York = 22:00Z in EST (all race days are EST).
  return new Date(now + 2 * 3600_000).toISOString().slice(0, 10);
}
function marketOpen(now = Date.now()) {
  const d = new Date(now), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mins >= 21 * 60 + 55 && mins < 22 * 60 + 15) return false; // rollover pause
  if (now >= Date.parse("2026-12-31T22:00:00Z") && now < WEEKEND_END) return false;
  const dow = d.getUTCDay();
  if (dow === 6) return false;
  if (dow === 0 && mins < 22 * 60 + 15) return false;
  if (dow === 5 && mins >= 22 * 60) return false;
  return now < DEADLINE;
}

async function tick() {
  const now = Date.now();
  const account = await api("/v1/account");
  const equity = Number(account.equity ?? 0);
  if (!(equity > 0)) throw new Error("equity unavailable");
  const dayKey = forexDayKey(now);
  if (state.dayKey !== dayKey) {
    state.dayKey = dayKey; state.dayStartEquity = equity; state.dayPeak = 0; save();
    log("new forex day", dayKey, "start equity", equity);
  }
  const dayRet = state.dayStartEquity > 0 ? equity / state.dayStartEquity - 1 : 0;
  state.dayPeak = Math.max(state.dayPeak, dayRet);
  if (dayRet <= DAY_STOP && state.pausedDay !== dayKey) {
    state.pausedDay = dayKey; log("day stop hit", dayRet, "flatten + pause", dayKey);
  }
  if ((dayRet >= DAY_LOCK || (state.dayPeak >= 0.004 && dayRet <= state.dayPeak * 0.5))
      && state.lockedDay !== dayKey && state.pausedDay !== dayKey) {
    state.lockedDay = dayKey; log("day lock hit", dayRet, "peak", state.dayPeak, "cut to 30%");
  }
  save();
  if (!marketOpen(now)) { log("market closed/paused, equity", equity, "dayRet", dayRet); return; }

  const mins = new Date(now).getUTCHours() * 60 + new Date(now).getUTCMinutes();
  const rebalanceWindow = mins >= 22 * 60 + 15 && mins < 23 * 60 + 45;
  let series = null, prices = {};
  if (!Object.keys(state.weights).length || (rebalanceWindow && state.lastRebalanceDay !== dayKey)) {
    series = {};
    for (const [pair, [, kraken]] of Object.entries(PAIRS)) {
      series[pair] = await dailyCloses(kraken);
      prices[pair] = series[pair].at(-1);
      await new Promise((r) => setTimeout(r, 1100)); // Kraken public rate limit
    }
    state.weights = targetWeights(series);
    state.lastRebalanceDay = dayKey; save();
    log("rebalance", dayKey, JSON.stringify(state.weights), "prices", JSON.stringify(prices));
  } else {
    // Sizing prices between rebalances: last Kraken close per pair is stale
    // intraday, so refresh closes only (still one public call per pair).
    for (const [pair, [, kraken]] of Object.entries(PAIRS)) {
      prices[pair] = (await dailyCloses(kraken)).at(-1);
      await new Promise((r) => setTimeout(r, 1100));
    }
  }

  Object.assign(lastPrices, prices);
  let scale = 1;
  if (now >= FLATTEN_AT || state.pausedDay === dayKey) scale = 0;
  else if (state.lockedDay === dayKey) scale = 0.3;
  else if (now >= Date.parse("2027-01-04T20:00:00Z")) scale = 0.5;
  else if (now >= WEEKEND_SCALE_AT && now < WEEKEND_END) scale = 0.75;
  log("tick equity", equity, "dayRet", dayRet.toFixed(5), "scale", scale);
  const positions = await positionsBySymbol();
  for (const pair of Object.keys(PAIRS)) {
    const target = (state.weights[pair] ?? 0) * scale * equity;
    await moveTo(pair, target, prices[pair], equity, positions);
  }
}

log("Nusantara Carry Compass starting, commit8", COMMIT8);
while (Date.now() < DEADLINE + 3600_000) {
  try { await tick(); } catch (err) { log("tick error", err.message); }
  await new Promise((r) => setTimeout(r, TICK_MS));
}
log("race window over, exiting");
