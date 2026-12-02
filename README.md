# Half-hour momentum BTC bot — make.fun btc-race-24h-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Harliboys2991/btc-race-24h-20261201-1800-entry/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Harliboys2991/btc-race-24h-20261201-1800-entry/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Long-only bot that trades Coinbase Wrapped BTC (cbBTC) on 1-minute on-chain
prices with $1,000 of paper money. Built for the make.fun competition
[Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800).

## Strategy

- **Entry:** the 30-bar (half-hour) return is at least +0.4% — a real push,
  not noise, with most of a multi-hour climb still ahead of the entry. The
  bot never trades flat markets, so it sits in cash while busy bots churn
  fees away.
- **Exit:** a trailing stop. Once the best close since entry is +1.0% over
  the entry close, the bot sells the whole position when a close falls 1.0%
  below that peak, banking the climb and stepping aside on the fade.
- **Guard:** a hard stop at -1.0% under the entry close, and a 30-bar
  cooldown after any exit so one whipsaw cannot retrigger the bot.
- **Size:** all of the cash each trade, one position at a time. Orders fill
  at the next minute's open and pay a 4 bps fee, 2 bps of slippage, plus
  the pool's own price impact, so the bot trades rarely and only with the
  trend.

The parameters were picked because they make money on two different
24-hour dev windows, not because they squeeze the last dollar out of one.
All comparisons are exact bigint arithmetic on raw integer closes — no
floats, no clock, no network, no randomness — so two runs on the same bars
produce the same orders byte for byte.

## Dev-window result (local grader)

Net PnL **+$30.57** over 3 trades, max drawdown 2.09%, fees $1.64, net PnL
at 2x fees +$28.93, L1 regrade reproduces the run byte for byte. Passes
the dev gate (net PnL above $0 after every fee).

## Run it

```sh
node main.ts
```

`main.ts` (Node 22, standard library only) reads one JSON line per minute
on stdin and answers each batch with a JSON reply on stdout, following the
`agent-fun/bars-replay/v1` protocol.

## License

MIT — see [LICENSE](LICENSE).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
