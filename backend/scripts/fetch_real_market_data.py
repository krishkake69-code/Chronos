"""Fetch real 3-year daily historical market data and overnight global cues for CHRONOS."""
from __future__ import annotations
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.data import ALL_SYMBOLS
from app.market_data import (
    CACHE_PATH,
    CUES_CACHE_PATH,
    FRONTEND_CUES_PATH,
    FRONTEND_REAL_PATH,
    fetch_all_real_market_data,
    fetch_global_cues,
    payload_to_arrays,
    write_cache_file,
)


def main() -> int:
    print(f"Fetching real 3y daily histories for {len(ALL_SYMBOLS)} instruments...")
    payload = fetch_all_real_market_data(ALL_SYMBOLS, range_str="3y")
    dates, prices, _ = payload_to_arrays(payload, ALL_SYMBOLS)

    assert len(dates) >= 200, f"Expected >=200 aligned days, got {len(dates)}"
    for s in ALL_SYMBOLS:
        arr = prices[s]
        assert len(arr) == len(dates)
        assert float(arr.min()) > 0, f"Non-positive price in {s}"

    write_cache_file(payload, CACHE_PATH)
    write_cache_file(payload, FRONTEND_REAL_PATH)

    print(f"SUCCESS: {payload['trading_days']} aligned trading days ({payload['start_date']} -> {payload['end_date']})")
    print(f"Provider: {payload['provider']}")
    print(f"Backend cache:  {CACHE_PATH} ({CACHE_PATH.stat().st_size // 1024} KB)")
    print(f"Frontend cache: {FRONTEND_REAL_PATH} ({FRONTEND_REAL_PATH.stat().st_size // 1024} KB)")
    if payload["warnings"]:
        print("Warnings:")
        for w in payload["warnings"]:
            print(f"  - {w}")

    print("Fetching real overnight global cues...")
    cues_payload = fetch_global_cues()
    write_cache_file(cues_payload, CUES_CACHE_PATH)
    write_cache_file(cues_payload, FRONTEND_CUES_PATH)
    print(f"Global cues: {len(cues_payload['cues'])} tickers saved -> {CUES_CACHE_PATH.name} & {FRONTEND_CUES_PATH.name}")
    print("Latest closes:", json.dumps({s: payload["prices"][s][-1] for s in ALL_SYMBOLS}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
