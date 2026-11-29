"""How swap volume spreads over Uniswap's fee tiers: does a higher fee push volume away?

Reads DefiLlama's yields API (every Uniswap v3 and v4 pool it tracks, with TVL, 7-day volume and fee yield), keeps a
snapshot in research/results/dex_pools_snapshot.json, and writes research/results/dex_fee_tiers.json.

Usage: python3 research/dex_fee_tiers.py            fetch a fresh snapshot, then analyze it
       python3 research/dex_fee_tiers.py --offline  analyze the committed snapshot
"""

import collections
import datetime
import json
import os
import statistics as st
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.path.join(HERE, "results")
SNAPSHOT = os.path.join(RESULTS, "dex_pools_snapshot.json")
URL = "https://yields.llama.fi/pools"
MIN_TVL = 50_000  # smaller pools are mostly noise
TIERS = [0.01, 0.05, 0.3, 1.0]  # Uniswap's standard fee tiers, in %


def fee_of(meta):
    try:
        return round(float(str(meta).strip().rstrip("%")), 2)
    except ValueError:
        return None


def fetch_snapshot():
    with urllib.request.urlopen(URL, timeout=300) as r:
        pools = json.load(r)["data"]
    keep = []
    for p in pools:
        fee = fee_of(p.get("poolMeta"))
        if p["project"] not in ("uniswap-v3", "uniswap-v4") or fee is None:
            continue
        if p.get("volumeUsd7d") is None or (p.get("tvlUsd") or 0) < MIN_TVL:
            continue
        keep.append(
            {
                "project": p["project"],
                "chain": p["chain"],
                "symbol": p["symbol"],
                "fee": fee,
                "tvlUsd": p["tvlUsd"],
                "volumeUsd7d": p["volumeUsd7d"],
                "feeApyPct": p.get("apyBase"),
                "pool": p["pool"],
            }
        )
    snap = {"source": URL, "fetched": datetime.date.today().isoformat(), "minTvlUsd": MIN_TVL, "pools": keep}
    with open(SNAPSHOT, "w") as f:
        json.dump(snap, f, indent=0)
    return snap


def analyze(snap):
    pools = snap["pools"]
    for p in pools:
        p["turnover"] = p["volumeUsd7d"] / 7 / p["tvlUsd"]  # volume per day per dollar of liquidity

    tiers = {}
    for t in TIERS:
        ps = [p for p in pools if p["fee"] == t]
        tiers[str(t)] = {
            "pools": len(ps),
            "medianDailyTurnover": st.median(p["turnover"] for p in ps),
            "medianFeeApyPct": st.median(p["feeApyPct"] or 0 for p in ps),
        }

    # The same pair on the same chain and protocol, in two or more tiers.
    by_pair = collections.defaultdict(list)
    for p in pools:
        by_pair[(p["project"], p["chain"], p["symbol"])].append(p)
    shares, lowest_wins, compared = [], 0, 0
    for ps in by_pair.values():
        if len({p["fee"] for p in ps}) < 2:
            continue
        volume = sum(p["volumeUsd7d"] for p in ps)
        if volume <= 0:
            continue
        lowest = min(ps, key=lambda p: p["fee"])
        lowest_volume = sum(p["volumeUsd7d"] for p in ps if p["fee"] == lowest["fee"])
        compared += 1
        lowest_wins += max(ps, key=lambda p: p["volumeUsd7d"])["fee"] == lowest["fee"]
        shares.append(lowest_volume / volume)

    examples = {}
    for key in [("uniswap-v3", "Ethereum", "USDC-WETH"), ("uniswap-v3", "Arbitrum", "WETH-USDC"),
                ("uniswap-v3", "Ethereum", "WBTC-WETH"), ("uniswap-v4", "Ethereum", "ETH-USDC")]:
        if key in by_pair:
            examples[" ".join(key)] = [
                {k: p[k] for k in ("fee", "tvlUsd", "volumeUsd7d", "turnover", "feeApyPct")}
                for p in sorted(by_pair[key], key=lambda p: p["fee"])
            ]

    out = {
        "fetched": snap["fetched"],
        "poolsAnalyzed": len(pools),
        "tiers": tiers,
        "samePair": {
            "pairsCompared": compared,
            "lowestTierHasMostVolume": lowest_wins,
            "medianVolumeShareOfLowestTier": st.median(shares),
        },
        "examples": examples,
    }
    with open(os.path.join(RESULTS, "dex_fee_tiers.json"), "w") as f:
        json.dump(out, f, indent=1)
    return out


def main():
    os.makedirs(RESULTS, exist_ok=True)
    if "--offline" in sys.argv:
        snap = json.load(open(SNAPSHOT))
    else:
        snap = fetch_snapshot()
    out = analyze(snap)
    print(json.dumps({k: out[k] for k in ("fetched", "poolsAnalyzed", "tiers", "samePair")}, indent=1))


if __name__ == "__main__":
    main()
