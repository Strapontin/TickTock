# Research

A backtest of TickTock strategies on real prices, and a look at how Uniswap's fee tiers share volume. The write-up is [docs/PROFITABILITY.md](../docs/PROFITABILITY.md).

Python 3.10 or later, standard library only.

| File | What it does |
|---|---|
| `fetch_binance.py` | Downloads Binance's 1-minute candles for 7 pairs over 12 months into `data/` (ignored by git), checked against Binance's SHA-256 checksums |
| `backtest.py` | Runs monthly TickTock ladders over those prices, with the holding and Uniswap benchmarks and a random-walk control. Writes `results/backtest.json` |
| `dex_fee_tiers.py` | Reads Uniswap v3 and v4 pools from DefiLlama and compares volume and LP fees across fee tiers. Writes `results/dex_pools_snapshot.json` and `results/dex_fee_tiers.json` |
| `report.py` | Turns both results files into `results/summary.md` |

```sh
python3 research/fetch_binance.py
python3 research/backtest.py           # about 2 minutes
python3 research/dex_fee_tiers.py      # or --offline, to reuse the committed snapshot
python3 research/report.py
```

The model's assumptions are listed at the top of `backtest.py` and in section 4.1 of the write-up.
