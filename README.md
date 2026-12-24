[![make.fun](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f/86898901/solana-1h-paper-dec22/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f/86898901/solana-1h-paper-dec22/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f)

# Hourly Momentum Rotation

A deterministic paper bot for the make.fun Solana 1H sprint. It ranks seven symbols by 12-hour return and holds up to four leaders. The objective is net PnL above buy-and-hold on the unseen 72-hour window, with at least eight filled orders and at most 25% drawdown.

## Trading rules

- **Entry.** The 6-hour EMA must exceed the 18-hour EMA by more than 0.35%. The 12-hour return must exceed both 2% and twice the root mean square of the last 12 hourly returns. Eligible holdings get a 40 basis point bonus in the momentum ranking to reduce fee churn on close calls. Missing hours carry the last close into history. Only fresh bars can trigger orders.
- **Start.** Warmup updates history only. With no leaders in scored hours 2–7 (zero-based), the bot selects up to four starters using the available return history and allocates 3% each. These expire at hour 8 unless promoted. Four buys and four exits can meet the trade minimum in quiet markets.
- **Size.** Each leader targets 18% of equity. Six-hour simple RSI below 30 adds two percentage points only with positive momentum and trend. Above 1.5% hourly RMS volatility, size scales down inversely. The bot ignores changes below four percentage points on existing positions.
- **Exit.** Established positions can stay in the top four until the EMAs cross down or momentum falls to −1% or worse. A 6% loss from fee-inclusive cost triggers a sale. A filled full exit starts a five-hour cooldown. At 18% portfolio drawdown the bot attempts to liquidate and stops buying for the replay.
- **Execution.** Orders fill at the next open. Buys reserve available cash, respect the 25% cap and include fees. The bot checks the $1 minimum and allows 200 bps slippage on buys and 300 on sells. The simulator charges 10 bps fees, 5 bps slippage and pool impact. Gaps and rejected orders can prevent fills or push losses beyond stop levels.
- **Close.** The protocol gives warmup length but no total length. The bot requests exits at scored index 70, sends no orders at 71 and resumes normal evaluation if index 72 arrives. The harness rejects final-bar orders and liquidates any remainder. The longer dev replay also sees this scheduled reduction.

## Run locally

Use Node.js 22.18 or newer. No package install is needed. The vendored SDK reads newline-delimited hello, batch and done messages and emits one JSON reply per batch.

```sh
node main.ts < replay.ndjson
node --test tests/strategy.test.mjs
```

For the frozen dev replay, run the following from the unpacked kit directory with the absolute path to this repository. The process driver grades the committed version twice on the local Node runtime.

```sh
node cli/makefun.mjs grade-local --kit . --bot /absolute/path/to/repo --driver process
node cli/makefun.mjs grade-local --kit . --bot baselines/buy-and-hold --driver process
```

Local grades without a transcript bundle measure trading performance only. The competition separately checks the build record and repository at submission.
