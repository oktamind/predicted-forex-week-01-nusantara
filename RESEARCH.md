# Research notes — Nusantara Carry Compass

Data: Kraken public daily OHLC, ~720 candles per pair to 27 Dec 2026
(EURUSD, GBPUSD, AUDUSD, USDCAD, USDCHF, USDJPY, EURGBP). Backtest:
5-candle rebalanced books, 1bp turnover cost, rough constant carry priors
(long-pair annual rate diff: EURUSD -1.8%, GBPUSD +0.2%, AUDUSD -0.1%,
USDCAD +1.4%, USDCHF +3.3%, USDJPY +2.8%, EURGBP -2.0%), scored as rolling
5-day MPPM(gamma=10) windows (260/year).

Findings that set the design:

- Gross size is the dominant decision. At 1.5x gross every blend had
  negative mean 5-day MPPM (-0.04 to -0.08); at 0.6-0.8x gross the
  carry-leaning blends turned positive. The six USD pairs are one
  correlated USD factor, so "diversified" 1.5x is really a 1.5x single bet
  and gamma=10 punishes its variance quadratically.
- Carry-only was the best single signal (gross 0.8: mean MPPM +0.007,
  median +0.024, 59% of windows > 0, daily vol 0.31%). A 65/35
  carry/60-day-trend blend was close (mean +0.004, median +0.028, 56% > 0)
  and hedges the risk that the carry priors are wrong for this week, so the
  bot uses the blend at 0.9x gross, 0.28 per-pair cap.
- Fast trend (10/20-day) churned and scored worse than 60-day trend at
  every gross tested.
- EUR/GBP earns its place: 20-day vol ~0.17% (lowest of the set), negative
  carry when long, and it is the only position not driven by the USD
  factor. USD/JPY vol (~1.15%/day) keeps its vol-scaled weight small
  despite the strongest carry prior.
- Sibling windows for the chosen blend at 0.8x: early third mean MPPM
  -0.024, middle +0.008, late +0.040 — regime-dependent, not a sure edge.
  That is exactly why size stays small and each forex day is shaped:
  flatten after a -0.28% day, cut to 30% after +0.32%, trail peak gains,
  scale to 75% into the New Year weekend, flatten before the final cut.
  Concave daily scoring rewards truncating both tails.

Current signal at build time (27 Dec 2026): USD in a 60-day uptrend
(EURUSD -4.1%, GBPUSD -4.2%, AUDUSD -7.7%, USDCHF +4.3%, USDCAD +2.7%,
USDJPY +1.8%), so carry and trend agree on long USD vs EUR/CHF/CAD and
short EUR/GBP; GBPUSD/AUDUSD shorts are small because carry is ~flat there.

Risks: holiday-week liquidity and gap risk over New Year; financing on
predicted.gg may differ from the priors; a sharp USD reversal makes the
whole book lose together — the day-stop caps that at roughly -0.3% per
split before pausing.

## v1 post-mortem (27 Dec, first live hours) and v2 fix

The first agent's order loop re-read positions between 12% chunks, but the
positions API lags fills by several seconds, so it re-sent the same chunk
4-5 times per pair: EURGBP reached -48% of equity vs a -24% target,
USDCHF +23% vs +16%, and each later tick paid spread reversing the
overshoot (~$20-40/tick churn, equity -0.13% within hours). Rather than
keep a damaged tape, v2 starts a fresh agent (the rules allow starting
again; only the final entry is scored) with at most ONE capped order per
pair per tick, positions read once per tick, and a 2%-of-equity deadband.
Top-ups happen on later 10-minute ticks once positions have settled.
