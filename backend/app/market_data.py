from __future__ import annotations
import json
import math
import os
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
import httpx
import numpy as np

CACHE_PATH = Path(__file__).resolve().parent.parent / "data" / "market_cache.json"
FRONTEND_REAL_PATH = Path(__file__).resolve().parent.parent.parent / "frontend" / "public" / "data" / "market_data_real.json"
CUES_CACHE_PATH = Path(__file__).resolve().parent.parent / "data" / "global_cues_cache.json"
FRONTEND_CUES_PATH = Path(__file__).resolve().parent.parent.parent / "frontend" / "public" / "data" / "global_cues_real.json"
STALE_AFTER_HOURS = 24.0
CUES_STALE_AFTER_MINUTES = 15.0
MAX_FORWARD_FILL_DAYS = 5

GLOBAL_CUE_SPECS: List[Dict[str, str]] = [
    {"id": "NASDAQ", "symbol": "^IXIC", "label": "Nasdaq", "group": "US Equities", "currency": "USD"},
    {"id": "SP500", "symbol": "^GSPC", "label": "S&P 500", "group": "US Equities", "currency": "USD"},
    {"id": "USVIX", "symbol": "^VIX", "label": "US VIX", "group": "Volatility", "currency": "PTS"},
    {"id": "INDIAVIX", "symbol": "^INDIAVIX", "label": "India VIX", "group": "Volatility", "currency": "PTS"},
    {"id": "BRENT", "symbol": "BZ=F", "label": "Brent Crude", "group": "Commodities", "currency": "USD"},
    {"id": "GOLD", "symbol": "GC=F", "label": "COMEX Gold", "group": "Commodities", "currency": "USD"},
    {"id": "USDINR", "symbol": "INR=X", "label": "USD / INR", "group": "FX", "currency": "INR"},
    {"id": "NIFTY50", "symbol": "^NSEI", "label": "NIFTY 50", "group": "India Close", "currency": "INR"},
]


class MarketDataUnavailableError(RuntimeError):
    """Raised when real market data cannot be fetched and no cached history exists."""


@dataclass(frozen=True)
class InstrumentSpec:
    symbol: str
    exchange_symbol: str
    quote_currency: str
    corporate_action_note: str = ""


INSTRUMENT_REGISTRY: Dict[str, InstrumentSpec] = {
    "HDFCBANK": InstrumentSpec("HDFCBANK", "HDFCBANK.NS", "INR"),
    "ICICIBANK": InstrumentSpec("ICICIBANK", "ICICIBANK.NS", "INR"),
    "SBIN": InstrumentSpec("SBIN", "SBIN.NS", "INR"),
    "RELIANCE": InstrumentSpec("RELIANCE", "RELIANCE.NS", "INR"),
    "ONGC": InstrumentSpec("ONGC", "ONGC.NS", "INR"),
    "TCS": InstrumentSpec("TCS", "TCS.NS", "INR"),
    "INFY": InstrumentSpec("INFY", "INFY.NS", "INR"),
    "ITC": InstrumentSpec("ITC", "ITC.NS", "INR"),
    "TATAMOTORS": InstrumentSpec(
        "TATAMOTORS",
        "TMPV.NS",
        "INR",
        "Post-demerger Tata Motors Passenger Vehicles Ltd (NSE: TMPV.NS); legacy TATAMOTORS.NS symbol returns 404/delisted on Yahoo Finance.",
    ),
    "NIFTY50": InstrumentSpec("NIFTY50", "^NSEI", "INR"),
    "GOLD": InstrumentSpec(
        "GOLD",
        "GC=F",
        "USD",
        "COMEX Gold Futures proxy quoted in USD/oz; converted via USD/INR for INR portfolio valuation.",
    ),
    "BRENT": InstrumentSpec(
        "BRENT",
        "BZ=F",
        "USD",
        "ICE Brent Crude Futures proxy quoted in USD/bbl; converted via USD/INR for INR portfolio valuation.",
    ),
    "USDINR": InstrumentSpec("USDINR", "INR=X", "INR"),
}

PROVIDER_USER_AGENT = "Mozilla/5.0 (compatible; CHRONOS-Research/1.7; +https://chronos.krishkake69.workers.dev)"


def optional_provider_status() -> Dict[str, bool]:
    return {
        "yahoo_chart_v8": True,
        "frankfurter_fx": True,
        "alpha_vantage": bool(os.environ.get("ALPHA_VANTAGE_API_KEY", "").strip()),
        "twelve_data": bool(os.environ.get("TWELVE_DATA_API_KEY", "").strip()),
    }


def fetch_yahoo_series(exchange_symbol: str, range_str: str = "3y", timeout: float = 15.0) -> Tuple[Dict[str, float], Dict[str, Any]]:
    """Fetch daily adjusted (or close fallback) prices from Yahoo Finance Chart v8."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{exchange_symbol}"
    params = {"range": range_str, "interval": "1d", "events": "div,splits"}
    with httpx.Client(timeout=timeout, headers={"User-Agent": PROVIDER_USER_AGENT}, follow_redirects=True) as client:
        resp = client.get(url, params=params)
    if resp.status_code != 200:
        raise RuntimeError(f"Yahoo Chart HTTP {resp.status_code} for {exchange_symbol}")
    payload = resp.json()
    result_list = (payload.get("chart") or {}).get("result") or []
    if not result_list:
        err = (payload.get("chart") or {}).get("error")
        raise RuntimeError(f"Yahoo Chart empty result for {exchange_symbol}: {err}")
    res = result_list[0]
    meta = res.get("meta") or {}
    timestamps = res.get("timestamp") or []
    indicators = res.get("indicators") or {}
    adj_list = ((indicators.get("adjclose") or [{}])[0] or {}).get("adjclose") or []
    close_list = ((indicators.get("quote") or [{}])[0] or {}).get("close") or []

    series: Dict[str, float] = {}
    used_adjusted = False
    for i, ts in enumerate(timestamps):
        if ts is None:
            continue
        raw_val = None
        if i < len(adj_list) and adj_list[i] is not None:
            raw_val = adj_list[i]
            used_adjusted = True
        elif i < len(close_list) and close_list[i] is not None:
            raw_val = close_list[i]
        if raw_val is None:
            continue
        val = float(raw_val)
        if not math.isfinite(val) or val <= 0:
            continue
        dt_str = datetime.fromtimestamp(int(ts), tz=timezone.utc).date().isoformat()
        series[dt_str] = round(val, 4)

    if len(series) < 60:
        raise RuntimeError(f"Insufficient valid history ({len(series)} days) for {exchange_symbol}")

    info = {
        "currency": meta.get("currency") or "",
        "exchange_name": meta.get("exchangeName") or "",
        "symbol": meta.get("symbol") or exchange_symbol,
        "regular_market_price": meta.get("regularMarketPrice"),
        "regular_market_time": meta.get("regularMarketTime"),
        "price_type": "adjusted_close" if used_adjusted else "close",
        "observations": len(series),
    }
    return series, info


def fetch_frankfurter_usdinr(start_date: str, end_date: str, timeout: float = 15.0) -> Dict[str, float]:
    """Backup ECB reference FX rates for USD/INR."""
    url = f"https://api.frankfurter.app/{start_date}..{end_date}"
    with httpx.Client(timeout=timeout, headers={"User-Agent": PROVIDER_USER_AGENT}, follow_redirects=True) as client:
        resp = client.get(url, params={"from": "USD", "to": "INR"})
    if resp.status_code != 200:
        raise RuntimeError(f"Frankfurter FX HTTP {resp.status_code}")
    data = resp.json()
    rates = data.get("rates") or {}
    out: Dict[str, float] = {}
    for dt_str, obj in rates.items():
        v = obj.get("INR") if isinstance(obj, dict) else None
        if v is not None and math.isfinite(float(v)) and float(v) > 0:
            out[dt_str] = round(float(v), 4)
    if len(out) < 30:
        raise RuntimeError("Insufficient Frankfurter USD/INR observations")
    return out


def align_histories(
    symbols: List[str],
    raw_series: Dict[str, Dict[str, float]],
    master_symbol: str = "NIFTY50",
    max_ffill: int = MAX_FORWARD_FILL_DAYS,
) -> Tuple[List[str], Dict[str, List[float]], List[str]]:
    """Align daily series onto the NSE trading calendar with bounded forward-fill and no backfilling."""
    warnings: List[str] = []
    if master_symbol in raw_series and len(raw_series[master_symbol]) >= 60:
        calendar = sorted(raw_series[master_symbol].keys())
    else:
        all_dates = set()
        for s in symbols:
            if s in raw_series:
                all_dates.update(raw_series[s].keys())
        calendar = sorted(all_dates)

    if not calendar:
        raise MarketDataUnavailableError("No valid trading dates available across instruments.")

    filled: Dict[str, List[Optional[float]]] = {s: [] for s in symbols}
    for s in symbols:
        src = raw_series.get(s, {})
        if not src:
            raise MarketDataUnavailableError(f"Missing real market history for required symbol {s}.")
        sorted_src_dates = sorted(src.keys())
        last_val: Optional[float] = None
        last_dt: Optional[date] = None
        src_idx = 0
        ffill_count = 0
        for d_str in calendar:
            d_obj = date.fromisoformat(d_str)
            # Advance to latest observation <= d_str
            while src_idx < len(sorted_src_dates) and sorted_src_dates[src_idx] <= d_str:
                cand_str = sorted_src_dates[src_idx]
                last_val = src[cand_str]
                last_dt = date.fromisoformat(cand_str)
                src_idx += 1
            if d_str in src:
                filled[s].append(src[d_str])
            elif last_val is not None and last_dt is not None and (d_obj - last_dt).days <= max_ffill + 3:
                filled[s].append(last_val)
                ffill_count += 1
            else:
                filled[s].append(None)
        if ffill_count > 0:
            warnings.append(f"{s}: forward-filled {ffill_count} non-overlapping holiday/missing trading day(s).")

    # Keep only dates where ALL symbols have valid positive observations (prevents lookahead/backfill bias)
    aligned_dates: List[str] = []
    aligned_prices: Dict[str, List[float]] = {s: [] for s in symbols}
    for i, d_str in enumerate(calendar):
        if all(filled[s][i] is not None and float(filled[s][i]) > 0 for s in symbols):
            aligned_dates.append(d_str)
            for s in symbols:
                aligned_prices[s].append(round(float(filled[s][i]), 4))

    if len(aligned_dates) < 60:
        raise MarketDataUnavailableError(
            f"Aligned common trading history too short ({len(aligned_dates)} days)."
        )

    return aligned_dates, aligned_prices, warnings


def fetch_all_real_market_data(symbols: List[str], range_str: str = "3y") -> Dict[str, Any]:
    raw_series: Dict[str, Dict[str, float]] = {}
    meta_by_symbol: Dict[str, Dict[str, Any]] = {}
    warnings: List[str] = []
    providers_used = ["Yahoo Finance Chart v8"]

    for sym in symbols:
        spec = INSTRUMENT_REGISTRY[sym]
        try:
            s_data, s_info = fetch_yahoo_series(spec.exchange_symbol, range_str=range_str)
            raw_series[sym] = s_data
            meta_by_symbol[sym] = {
                **s_info,
                "exchange_symbol": spec.exchange_symbol,
                "quote_currency": spec.quote_currency,
                "corporate_action_note": spec.corporate_action_note,
            }
        except Exception as exc:
            if sym == "USDINR":
                # Documented fallback to ECB Frankfurter reference FX rates
                end_d = date.today().isoformat()
                start_d = (date.today() - timedelta(days=365 * 3 + 30)).isoformat()
                fx = fetch_frankfurter_usdinr(start_d, end_d)
                raw_series[sym] = fx
                meta_by_symbol[sym] = {
                    "currency": "INR",
                    "exchange_name": "ECB Reference (Frankfurter)",
                    "symbol": "USD/INR",
                    "price_type": "reference_rate",
                    "observations": len(fx),
                    "exchange_symbol": "USD/INR (ECB)",
                    "quote_currency": "INR",
                    "corporate_action_note": "",
                }
                providers_used.append("Frankfurter ECB FX")
                warnings.append(f"USDINR fell back to Frankfurter ECB reference rates ({exc}).")
            else:
                raise MarketDataUnavailableError(f"Failed to fetch {sym} ({spec.exchange_symbol}): {exc}") from exc

    dates, prices, align_warnings = align_histories(symbols, raw_series)
    warnings.extend(align_warnings)

    fetched_at = datetime.now(timezone.utc).isoformat()
    latest_obs = dates[-1]
    coverage_note = (
        f"{len(dates)} aligned NSE trading days ({dates[0]} to {latest_obs}). "
        f"GOLD (GC=F) and BRENT (BZ=F) are USD futures proxies; TATAMOTORS tracks post-demerger TMPV.NS."
    )

    return {
        "schema_version": 1,
        "is_synthetic": False,
        "data_status": "Latest Available Close",
        "provider": " + ".join(providers_used),
        "provenance": "Real daily adjusted/close historical market data sourced from Yahoo Finance Chart v8 (NSE equities, NIFTY 50, COMEX Gold, ICE Brent, USD/INR).",
        "fetched_at": fetched_at,
        "start_date": dates[0],
        "end_date": latest_obs,
        "latest_observation_date": latest_obs,
        "trading_days": len(dates),
        "coverage_note": coverage_note,
        "warnings": warnings,
        "instruments": meta_by_symbol,
        "symbols": symbols,
        "dates": dates,
        "prices": prices,
    }


def _compute_is_stale(fetched_at_iso: str, max_age_hours: float = STALE_AFTER_HOURS) -> bool:
    try:
        dt = datetime.fromisoformat(fetched_at_iso.replace("Z", "+00:00"))
        age_hours = (datetime.now(timezone.utc) - dt).total_seconds() / 3600.0
        # Allow slightly longer staleness over weekends
        weekday = datetime.now(timezone.utc).weekday()
        limit = max_age_hours * 3.0 if weekday in (5, 6, 0) else max_age_hours
        return age_hours > limit
    except Exception:
        return True


def write_cache_file(payload: Dict[str, Any], path: Path = CACHE_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")


def read_cache_file(path: Path = CACHE_PATH) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or "dates" not in data or "prices" not in data:
            return None
        if data.get("is_synthetic"):
            return None
        return data
    except Exception:
        return None


def payload_to_arrays(payload: Dict[str, Any], symbols: List[str]) -> Tuple[List[str], Dict[str, np.ndarray], np.ndarray]:
    dates: List[str] = list(payload["dates"])
    prices: Dict[str, np.ndarray] = {}
    for s in symbols:
        arr = np.asarray(payload["prices"][s], dtype=np.float64)
        if len(arr) != len(dates) or not np.all(np.isfinite(arr)) or np.any(arr <= 0):
            raise MarketDataUnavailableError(f"Invalid cached price series for {s}.")
        prices[s] = arr
    # Log returns aligned with prices[1:], plus prepended first-day zero?
    # Keep returns length == len(dates) - 1? Check: existing code expects len(dates) == returns.shape[0]
    n_days = len(dates)
    returns = np.zeros((n_days, len(symbols)), dtype=np.float64)
    for i, s in enumerate(symbols):
        p = prices[s]
        returns[1:, i] = np.log(p[1:] / p[:-1])
    # Drop the very first row so every return row is a genuine day-over-day return (no artificial 0 row)
    dates = dates[1:]
    prices = {s: prices[s][1:] for s in symbols}
    returns = returns[1:]
    return dates, prices, returns


def load_or_refresh_market_data(
    symbols: List[str],
    force_refresh: bool = False,
    allow_network: bool = True,
) -> Dict[str, Any]:
    """Load real cached market data, refreshing when requested or stale; NEVER silently substitutes synthetic data."""
    cached = read_cache_file()
    if cached and not force_refresh:
        is_stale = _compute_is_stale(cached.get("fetched_at", ""))
        cached_copy = {**cached, "is_stale": is_stale}
        if is_stale:
            cached_copy["data_status"] = "Cached Market Data"
            warns = list(cached_copy.get("warnings") or [])
            msg = f"Showing cached market data fetched at {cached_copy.get('fetched_at', 'unknown')}."
            if msg not in warns:
                warns.append(msg)
            cached_copy["warnings"] = warns
        else:
            cached_copy["data_status"] = cached.get("data_status") or "Latest Available Close"
        return cached_copy

    if allow_network:
        try:
            fresh = fetch_all_real_market_data(symbols)
            write_cache_file(fresh, CACHE_PATH)
            return {**fresh, "is_stale": False}
        except Exception as exc:
            if cached:
                stale_copy = {**cached, "is_stale": True, "data_status": "Cached Market Data"}
                warns = list(stale_copy.get("warnings") or [])
                warns.append(f"Live provider refresh failed; preserving last valid cache ({exc}).")
                stale_copy["warnings"] = warns
                return stale_copy
            raise MarketDataUnavailableError(str(exc)) from exc

    if cached:
        return {**cached, "is_stale": _compute_is_stale(cached.get("fetched_at", "")), "data_status": "Cached Market Data"}

    raise MarketDataUnavailableError(
        "No cached real market data found and network refresh is disabled."
    )


def fetch_global_cues(timeout: float = 12.0) -> Dict[str, Any]:
    """Fetch real latest overnight/global cue closes from Yahoo Finance Chart v8."""
    cues: List[Dict[str, Any]] = []
    warnings: List[str] = []
    with httpx.Client(timeout=timeout, headers={"User-Agent": PROVIDER_USER_AGENT}, follow_redirects=True) as client:
        for spec in GLOBAL_CUE_SPECS:
            try:
                resp = client.get(
                    f"https://query1.finance.yahoo.com/v8/finance/chart/{spec['symbol']}",
                    params={"range": "5d", "interval": "1d"},
                )
                if resp.status_code != 200:
                    warnings.append(f"{spec['id']} ({spec['symbol']}): HTTP {resp.status_code}")
                    continue
                payload = resp.json()
                result_list = (payload.get("chart") or {}).get("result") or []
                if not result_list:
                    warnings.append(f"{spec['id']}: empty response")
                    continue
                res = result_list[0]
                meta = res.get("meta") or {}
                raw_closes = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
                closes = [float(x) for x in raw_closes if x is not None and math.isfinite(float(x)) and float(x) > 0]
                if len(closes) < 2:
                    warnings.append(f"{spec['id']}: fewer than 2 daily bars")
                    continue
                price = closes[-1]
                prev_close = closes[-2]
                change_pct = ((price / prev_close) - 1.0) * 100.0
                mkt_ts = meta.get("regularMarketTime")
                mkt_iso = datetime.fromtimestamp(int(mkt_ts), tz=timezone.utc).isoformat() if mkt_ts else None
                cues.append({
                    "id": spec["id"],
                    "symbol": spec["symbol"],
                    "label": spec["label"],
                    "group": spec["group"],
                    "currency": spec["currency"],
                    "price": round(price, 2),
                    "prev_close": round(prev_close, 2),
                    "change_pct": round(change_pct, 2),
                    "market_time_iso": mkt_iso,
                })
            except Exception as exc:
                warnings.append(f"{spec['id']} ({spec['symbol']}): {exc}")

    if len(cues) < 4:
        raise MarketDataUnavailableError(
            f"Only {len(cues)}/{len(GLOBAL_CUE_SPECS)} global cues fetched successfully."
        )

    fetched_at = datetime.now(timezone.utc).isoformat()
    return {
        "schema_version": 1,
        "provider": "Yahoo Finance Chart v8",
        "data_status": "Latest Available Close",
        "fetched_at": fetched_at,
        "is_stale": False,
        "is_synthetic": False,
        "cues": cues,
        "warnings": warnings,
    }


def read_cues_cache(path: Path = CUES_CACHE_PATH) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("cues"), list) or not data["cues"]:
            return None
        if data.get("is_synthetic"):
            return None
        return data
    except Exception:
        return None


def _is_cues_stale(fetched_at_iso: str, max_minutes: float = CUES_STALE_AFTER_MINUTES) -> bool:
    try:
        dt = datetime.fromisoformat(fetched_at_iso.replace("Z", "+00:00"))
        age_min = (datetime.now(timezone.utc) - dt).total_seconds() / 60.0
        return age_min > max_minutes
    except Exception:
        return True


def load_or_refresh_global_cues(
    force_refresh: bool = False,
    allow_network: bool = True,
) -> Dict[str, Any]:
    cached = read_cues_cache()
    if cached and not force_refresh and not _is_cues_stale(cached.get("fetched_at", "")):
        return {**cached, "is_stale": False}

    if allow_network:
        try:
            fresh = fetch_global_cues()
            write_cache_file(fresh, CUES_CACHE_PATH)
            return fresh
        except Exception as exc:
            if cached:
                warns = list(cached.get("warnings") or [])
                warns.append(f"Live cue refresh failed; preserving cached cues ({exc}).")
                return {**cached, "is_stale": True, "data_status": "Cached Market Data", "warnings": warns}
            raise MarketDataUnavailableError(str(exc)) from exc

    if cached:
        return {**cached, "is_stale": True, "data_status": "Cached Market Data"}

    raise MarketDataUnavailableError("No cached global cues found and network refresh is disabled.")
