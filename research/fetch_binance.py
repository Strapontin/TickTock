"""Downloads Binance's public 1-minute spot candles, one zip per pair and month, and checks each against its
published SHA-256 checksum. Files land in research/data/, which git ignores.

Usage: python3 research/fetch_binance.py
"""

import hashlib
import os
import sys
import urllib.request

PAIRS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT", "PEPEUSDT", "ETHBTC"]
MONTHS = [f"2025-{m:02d}" for m in (11, 12)] + [f"2026-{m:02d}" for m in range(1, 11)]
BASE = "https://data.binance.vision/data/spot/monthly/klines"
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def main() -> None:
    os.makedirs(DATA, exist_ok=True)
    for pair in PAIRS:
        for month in MONTHS:
            name = f"{pair}-1m-{month}.zip"
            path = os.path.join(DATA, name)
            url = f"{BASE}/{pair}/1m/{name}"
            expected = fetch(url + ".CHECKSUM").decode().split()[0]
            if os.path.exists(path) and hashlib.sha256(open(path, "rb").read()).hexdigest() == expected:
                continue
            body = fetch(url)
            if hashlib.sha256(body).hexdigest() != expected:
                sys.exit(f"checksum mismatch: {name}")
            with open(path, "wb") as f:
                f.write(body)
            print(f"{name}: {len(body) / 1e6:.1f} MB")
    print("all files present and verified")


if __name__ == "__main__":
    main()
