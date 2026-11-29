"""Backtests TickTock strategies on real price history, and compares them with holding and with a Uniswap range
position over the same prices. Standard library only.

Model (docs/PROFITABILITY.md section 4.1 explains each choice):
- Market prices are Binance 1-minute candles. Arbitrage bots keep the pool in line with them.
- Each calendar month, a maker spreads $10,000 evenly over a ladder of TickTock strategies, one per sell level, every
  `levelSpacing` ticks, with both levels within `range` ticks of the starting price. A strategy below the price
  starts with the quote token (a bid), one above it with the base token (an ask), bought at the starting price.
- An order fills at its level's price, 1.0001^(L + 0.5), once the market goes past the level's far edge by `buffer`.
  The buffer stands for the arbitrage bot's costs. The maker still gets its limit price; the buffer only makes
  fills later and rarer.
- Each strategy fills at most once per candle. Moves inside a candle are lost, so this undercounts round trips.
- The pool fee `fee` is paid by the swapper and credited to the maker. A bot only fills once the price clears the
  fee too, so the trigger is `buffer + fee` past the edge.
- Every flip happens: keepers flip what swaps leave behind.
- The Uniswap benchmark is the same ladder with no spread: a one-tick position at every level, with the same capital
  per level, that converts back and forth as the price crosses it, without fees. Its value depends only on the final
  price, and its loss against holding is the impermanent loss a fee-earning position must cover.
- The control replays each month as a random walk: the same candles, in the same order, each one up or down at
  random (see `random_walk`). With no trend and no mean reversion, the ladder's expected edge over holding is zero,
  minus what the arbitrage bots keep. The control checks that, and shows what the mechanism does on its own.

Usage: python3 research/backtest.py   (after research/fetch_binance.py). Writes research/results/backtest.json.
"""

import csv
import heapq
import io
import json
import math
import os
import random
import statistics as st
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
RESULTS = os.path.join(HERE, "results")

PAIRS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT", "PEPEUSDT", "ETHBTC"]
MONTHS = [f"2025-{m:02d}" for m in (11, 12)] + [f"2026-{m:02d}" for m in range(1, 11)]

CAPITAL = 10_000.0
LEVEL_SPACING = 10  # ticks, as on the testnet deployment
RANGE = 2000  # ticks each side of the starting price: about -18% to +22%
SPREADS = [20, 50, 100, 200]  # ticks: about 0.2%, 0.5%, 1% and 2%
BUFFERS = [0.0, 0.0005, 0.001]  # how far past a level the market must go before a bot fills it
BASE_BUFFER = 0.0005
FEES = [0.0, 0.0005]  # TickTock pool fee: 0% and 0.05%
CONTROLS = 10  # random-walk replays per month

LOG_TICK = math.log(1.0001)


def price(tick: float) -> float:
    return math.exp(tick * LOG_TICK)


def load_month(pair: str, month: str):
    """Returns the month's candles as lists of opens, highs, lows and closes."""
    o, h, l, c = [], [], [], []
    with zipfile.ZipFile(os.path.join(DATA, f"{pair}-1m-{month}.zip")) as z:
        with z.open(z.namelist()[0]) as f:
            for row in csv.reader(io.TextIOWrapper(f)):
                o.append(float(row[1]))
                h.append(float(row[2]))
                l.append(float(row[3]))
                c.append(float(row[4]))
    return o, h, l, c


def random_walk(candles, rng: random.Random):
    """The month's candles in their real order and sizes, each one up or down at random: a random walk with the
    month's real volatility, calm and wild periods included, but no trend and no mean reversion.

    A candle is mirrored (every move relative to the previous close inverted) with the probability that makes the
    price a martingale: E[next close] = previous close. Under a martingale, trading at fixed prices has no expected
    edge over holding, so this control shows what the mechanism alone does.
    """
    o, h, l, c = candles
    so, sh, sl, sc = [], [], [], []
    prev = o[0]
    for i in range(len(o)):
        ref = o[0] if i == 0 else c[i - 1]
        gap, hr, lr, cr = o[i] / ref, h[i] / o[i], l[i] / o[i], c[i] / o[i]
        r = abs(math.log(gap * cr))
        # Up with probability p, mirrored with 1 - p, so that p e^r + (1 - p) e^-r = 1.
        up = rng.random() < (0.5 if r == 0 else (1 - math.exp(-r)) / (math.exp(r) - math.exp(-r)))
        if (gap * cr >= 1) != up:
            gap, hr, lr, cr = 1 / gap, 1 / lr, 1 / hr, 1 / cr
        op = prev * gap
        so.append(op)
        sh.append(op * hr)
        sl.append(op * lr)
        sc.append(op * cr)
        prev = op * cr
    return so, sh, sl, sc


def ladder(t0: float, spread: int, spacing: int, width: int):
    """The strategies whose two levels fit in [t0 - width, t0 + width]: (sell level, buy level, starts as a bid)."""
    out = []
    first = math.ceil((t0 - width + spread) / spacing) * spacing
    last = math.floor((t0 + width) / spacing) * spacing
    for s in range(first, last + 1, spacing):
        b = s - spread
        if t0 < b + 1:
            is_bid = False  # both levels above the price: hold the base token, ask at S
        elif t0 > s:
            is_bid = True  # both below: hold the quote token, bid at B
        else:
            is_bid = t0 >= (s + b + 1) / 2  # straddling: the side the price is closer to
        out.append((s, b, is_bid))
    return out


def run_ladder(candles, spread: int, buffer: float, fee: float, spacing=LEVEL_SPACING, width=RANGE):
    o, h, l, c = candles
    p0, p_end = o[0], c[-1]
    t0 = math.log(p0) / LOG_TICK
    strategies = ladder(t0, spread, spacing, width)
    n = len(strategies)
    per = CAPITAL / n
    trigger = buffer + fee

    base = [0.0] * n
    quote = [0.0] * n
    cycle_start = [0.0] * n  # the starting token's amount when the current round trip began
    starts_bid = [False] * n
    asks, bids = [], []  # heaps of (trigger price, index); bids are negated for a max-heap
    hodl = 0.0
    for i, (s, b, is_bid) in enumerate(strategies):
        starts_bid[i] = is_bid
        if is_bid:
            quote[i] = per
            cycle_start[i] = per
            bids.append((-price(b) * (1 - trigger), i))
            hodl += per
        else:
            base[i] = per / p0
            cycle_start[i] = base[i]
            asks.append((price(s + 1) * (1 + trigger), i))
            hodl += base[i] * p_end
    heapq.heapify(asks)
    heapq.heapify(bids)

    fills = 0
    realized = 0.0  # profit of completed round trips, in the quote token at the closing fill's price
    for k in range(len(o)):
        hi, lo = h[k], l[k]
        new_asks, new_bids = [], []
        while asks and asks[0][0] <= hi:
            _, i = heapq.heappop(asks)
            s, b, _ = strategies[i]
            fill = price(s + 0.5)
            quote[i] = base[i] * fill * (1 + fee)
            base[i] = 0.0
            fills += 1
            if starts_bid[i]:  # bought then sold: a round trip in the quote token
                realized += quote[i] - cycle_start[i]
                cycle_start[i] = quote[i]
            new_bids.append((-price(b) * (1 - trigger), i))
        while bids and -bids[0][0] >= lo:
            _, i = heapq.heappop(bids)
            s, b, _ = strategies[i]
            fill = price(b + 0.5)
            base[i] = quote[i] / fill * (1 + fee)
            quote[i] = 0.0
            fills += 1
            if not starts_bid[i]:  # sold then bought back: a round trip in the base token
                realized += (base[i] - cycle_start[i]) * fill
                cycle_start[i] = base[i]
            new_asks.append((price(s + 1) * (1 + trigger), i))
        # Re-posted orders can fill from the next candle on.
        for e in new_asks:
            heapq.heappush(asks, e)
        for e in new_bids:
            heapq.heappush(bids, e)

    value = sum(quote) + sum(base) * p_end
    return {
        "strategies": n,
        "fills": fills,
        "roundTripsPerStrategy": fills / 2 / n,
        "realizedPct": 100 * realized / CAPITAL,
        "excessPct": 100 * (value - hodl) / CAPITAL,
        "hodlPct": 100 * (hodl - CAPITAL) / CAPITAL,
    }


def range_position(candles, spacing=LEVEL_SPACING, width=RANGE):
    """A Uniswap range position over the same levels with the same capital per level, without fees: its return
    against holding, which is minus its impermanent loss."""
    o, c = candles[0], candles[3]
    p0, p_end = o[0], c[-1]
    t0 = math.log(p0) / LOG_TICK
    t_end = math.log(p_end) / LOG_TICK
    levels = range(math.ceil((t0 - width) / spacing) * spacing, math.floor((t0 + width) / spacing) * spacing + 1, spacing)
    per = CAPITAL / len(levels)
    excess = 0.0
    for lv in levels:
        mid = price(lv + 0.5)
        if lv + 1 > t0:  # starts as the base token; sold at the level if the price ends above it
            if t_end >= lv + 1:
                excess += per / p0 * (mid - p_end)
        elif t_end <= lv:  # starts as the quote token; bought at the level if the price ends below it
            excess += per / mid * p_end - per
    return 100 * excess / CAPITAL


def volatility(candles) -> float:
    """Annualized volatility of 1-minute log returns, in %."""
    c = candles[3]
    r = [math.log(c[i] / c[i - 1]) for i in range(1, len(c))]
    return 100 * st.pstdev(r) * math.sqrt(525_600)


def main() -> None:
    os.makedirs(RESULTS, exist_ok=True)
    rows = []
    for pair in PAIRS:
        for month in MONTHS:
            candles = load_month(pair, month)
            rng = random.Random(f"{pair}-{month}")
            controls = [random_walk(candles, rng) for _ in range(CONTROLS)]
            control_range = st.mean(range_position(x) for x in controls)
            base_row = {
                "pair": pair,
                "month": month,
                "start": candles[0][0],
                "end": candles[3][-1],
                "volatilityPct": volatility(candles),
                "rangePositionExcessPct": range_position(candles),
            }
            for spread in SPREADS:
                for buffer in BUFFERS:
                    for fee in FEES:
                        if fee and buffer != BASE_BUFFER:
                            continue
                        r = run_ladder(candles, spread, buffer, fee)
                        row = dict(base_row, spread=spread, buffer=buffer, fee=fee, **r)
                        if buffer == BASE_BUFFER and fee == 0:
                            ctrl = [run_ladder(x, spread, buffer, fee) for x in controls]
                            row["randomWalkExcessPct"] = st.mean(x["excessPct"] for x in ctrl)
                            row["randomWalkRealizedPct"] = st.mean(x["realizedPct"] for x in ctrl)
                            row["randomWalkRangePositionExcessPct"] = control_range
                        rows.append(row)
            print(pair, month, f"vol {base_row['volatilityPct']:.0f}%", flush=True)
    with open(os.path.join(RESULTS, "backtest.json"), "w") as f:
        json.dump(
            {
                "model": {
                    "capital": CAPITAL,
                    "levelSpacing": LEVEL_SPACING,
                    "rangeTicks": RANGE,
                    "spreads": SPREADS,
                    "buffers": BUFFERS,
                    "baseBuffer": BASE_BUFFER,
                    "fees": FEES,
                    "randomWalkReplays": CONTROLS,
                    "pairs": PAIRS,
                    "months": MONTHS,
                    "source": "Binance spot 1-minute klines, data.binance.vision",
                },
                "rows": rows,
            },
            f,
            indent=1,
        )


if __name__ == "__main__":
    main()
