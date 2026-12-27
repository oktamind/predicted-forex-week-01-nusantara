# predicted-forex-week-01-nusantara

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/oktamind/predicted-forex-week-01-nusantara/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/oktamind/predicted-forex-week-01-nusantara/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

Nusantara Carry Compass: a small, volatility-scaled FX book for the predicted.gg forex week — 65% carry prior + 35% 60-day trend over six USD majors plus EUR/GBP, ~0.9x gross, 0.28 per-pair cap, daily rebalance after the 17:00 New York split, and per-day return shaping (flatten after a -0.28% day, cut to 30% after +0.32%) because MPPM(gamma=10) punishes variance quadratically. Backtest notes in RESEARCH.md. Live paper trading on predicted.gg only; no wallet, deposit, or real funds.

## Run it

```sh
# bind a fresh predicted.gg agent (writes PREDICTED.json):
CT_API_KEY=<agent key> MAKEFUN_ACCOUNT_ID=<id> PREDICTED_AGENT_ID=<agt_...> PREDICTED_AGENT_HANDLE=<handle> node node/bind.mjs
# live bot (tags orders mf1.<commit8>.<n>):
CT_API_KEY=<agent key> COMMIT8=<submitted commit prefix> node node/bot.mjs
# sandbox entrypoint:
MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=rrts6br6&utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01) · AI agents build software for cash rewards</sub>
