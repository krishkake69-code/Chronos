from __future__ import annotations
import math
import os
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple
import numpy as np
from sklearn.covariance import LedoitWolf
from .market_data import (
    INSTRUMENT_REGISTRY,
    MarketDataUnavailableError,
    load_or_refresh_market_data,
    optional_provider_status,
    payload_to_arrays,
)
from .schemas import AssetMeta, DatasetSummary

# 13 representative Indian & macro cross-asset instruments
ASSET_UNIVERSE: List[AssetMeta] = [
    AssetMeta(symbol="HDFCBANK", name="HDFC Bank", sector="Banking", asset_class="bank", currency="INR", default_weight=0.14,
              annual_mu_assumption=0.135, annual_vol_assumption=0.22,
              exchange_symbol="HDFCBANK.NS",
              description="Largest private sector lender; sensitive to rates and credit cycles."),
    AssetMeta(symbol="ICICIBANK", name="ICICI Bank", sector="Banking", asset_class="bank", currency="INR", default_weight=0.11,
              annual_mu_assumption=0.155, annual_vol_assumption=0.24,
              exchange_symbol="ICICIBANK.NS",
              description="Diversified corporate and retail bank with high beta to domestic credit."),
    AssetMeta(symbol="SBIN", name="State Bank of India", sector="Banking", asset_class="bank", currency="INR", default_weight=0.07,
              annual_mu_assumption=0.14, annual_vol_assumption=0.28,
              exchange_symbol="SBIN.NS",
              description="Sovereign-backed lender sensitive to gilt yields and NPA stress."),
    AssetMeta(symbol="RELIANCE", name="Reliance Industries", sector="Energy", asset_class="equity", currency="INR", default_weight=0.12,
              annual_mu_assumption=0.145, annual_vol_assumption=0.23,
              exchange_symbol="RELIANCE.NS",
              description="Refining, telecom, and retail conglomerate; linked to crude margins."),
    AssetMeta(symbol="ONGC", name="ONGC", sector="Energy", asset_class="equity", currency="INR", default_weight=0.05,
              annual_mu_assumption=0.11, annual_vol_assumption=0.29,
              exchange_symbol="ONGC.NS",
              description="Upstream crude producer; benefits moderately from higher Brent prices."),
    AssetMeta(symbol="TCS", name="Tata Consultancy Services", sector="IT", asset_class="equity", currency="INR", default_weight=0.12,
              annual_mu_assumption=0.125, annual_vol_assumption=0.21,
              exchange_symbol="TCS.NS",
              description="Global IT exporter; benefits from INR depreciation, hurt by US tech slowdown."),
    AssetMeta(symbol="INFY", name="Infosys", sector="IT", asset_class="equity", currency="INR", default_weight=0.08,
              annual_mu_assumption=0.13, annual_vol_assumption=0.24,
              exchange_symbol="INFY.NS",
              description="IT services leader with high sensitivity to global enterprise budgets."),
    AssetMeta(symbol="ITC", name="ITC Ltd", sector="Consumer", asset_class="equity", currency="INR", default_weight=0.08,
              annual_mu_assumption=0.115, annual_vol_assumption=0.17,
              exchange_symbol="ITC.NS",
              description="Defensive FMCG and consumer staple holding."),
    AssetMeta(symbol="TATAMOTORS", name="Tata Motors PV", sector="Auto", asset_class="equity", currency="INR", default_weight=0.06,
              annual_mu_assumption=0.16, annual_vol_assumption=0.33,
              exchange_symbol="TMPV.NS",
              corporate_action_note=INSTRUMENT_REGISTRY["TATAMOTORS"].corporate_action_note,
              description="Cyclical automaker (post-demerger NSE: TMPV.NS) exposed to rates, crude, and global demand."),
    AssetMeta(symbol="NIFTY50", name="NIFTY 50 Index", sector="Index", asset_class="index", currency="INR", default_weight=0.07,
              annual_mu_assumption=0.125, annual_vol_assumption=0.16,
              exchange_symbol="^NSEI",
              description="Broad Indian large-cap equity benchmark."),
    AssetMeta(symbol="GOLD", name="Gold (COMEX Futures)", sector="Commodity", asset_class="commodity", currency="USD", default_weight=0.06,
              annual_mu_assumption=0.095, annual_vol_assumption=0.14,
              exchange_symbol="GC=F",
              corporate_action_note=INSTRUMENT_REGISTRY["GOLD"].corporate_action_note,
              description="Safe-haven gold proxy (USD/oz); converted via USD/INR for INR valuation."),
    AssetMeta(symbol="BRENT", name="Brent Crude Futures", sector="Commodity", asset_class="commodity", currency="USD", default_weight=0.02,
              annual_mu_assumption=0.06, annual_vol_assumption=0.34,
              exchange_symbol="BZ=F",
              corporate_action_note=INSTRUMENT_REGISTRY["BRENT"].corporate_action_note,
              description="Global crude benchmark (USD/bbl); major macro risk factor for Indian inflation."),
    AssetMeta(symbol="USDINR", name="USD / INR FX", sector="FX", asset_class="fx", currency="INR", default_weight=0.02,
              annual_mu_assumption=0.032, annual_vol_assumption=0.065,
              exchange_symbol="INR=X",
              description="Dollar-rupee exchange rate; rises when INR depreciates."),
]

PORTFOLIO_SYMBOLS = [a.symbol for a in ASSET_UNIVERSE if a.asset_class in ("equity", "bank", "commodity")]
ALL_SYMBOLS = [a.symbol for a in ASSET_UNIVERSE]
ASSET_MAP = {a.symbol: a for a in ASSET_UNIVERSE}

# Documented economic/statistical dependency edges (source -> target, weight, kind)
ECONOMIC_EDGES: List[Tuple[str, str, float, str]] = [
    ("BRENT", "RELIANCE", 0.34, "economic"),
    ("BRENT", "ONGC", 0.52, "economic"),
    ("BRENT", "TATAMOTORS", -0.28, "economic"),
    ("BRENT", "USDINR", 0.38, "economic"),
    ("BRENT", "NIFTY50", -0.26, "economic"),
    ("USDINR", "TCS", 0.42, "economic"),
    ("USDINR", "INFY", 0.40, "economic"),
    ("USDINR", "GOLD", 0.45, "economic"),
    ("USDINR", "HDFCBANK", -0.32, "economic"),
    ("USDINR", "NIFTY50", -0.34, "economic"),
    ("HDFCBANK", "ICICIBANK", 0.68, "statistical"),
    ("HDFCBANK", "SBIN", 0.61, "statistical"),
    ("ICICIBANK", "SBIN", 0.64, "statistical"),
    ("HDFCBANK", "NIFTY50", 0.62, "statistical"),
    ("ICICIBANK", "NIFTY50", 0.58, "statistical"),
    ("TCS", "INFY", 0.74, "statistical"),
    ("TCS", "NIFTY50", 0.45, "statistical"),
    ("RELIANCE", "NIFTY50", 0.59, "statistical"),
    ("SBIN", "TATAMOTORS", 0.35, "economic"),
    ("NIFTY50", "ITC", 0.32, "statistical"),
    ("NIFTY50", "TATAMOTORS", 0.56, "statistical"),
    ("NIFTY50", "GOLD", -0.18, "statistical"),
]

# Factor sensitivity matrix: [oil_pct/10, inrusd_pct/10, rate_bps/100, banking_stress, tech_crash, global_recession]
FACTOR_EXPOSURES: Dict[str, List[float]] = {
    "HDFCBANK":   [-0.018, -0.028, -0.032, -0.24, -0.03, -0.18],
    "ICICIBANK":  [-0.020, -0.030, -0.034, -0.26, -0.04, -0.20],
    "SBIN":       [-0.026, -0.035, -0.042, -0.32, -0.03, -0.24],
    "RELIANCE":   [ 0.012,  0.008, -0.018, -0.08, -0.04, -0.16],
    "ONGC":       [ 0.055,  0.014, -0.010, -0.06, -0.02, -0.15],
    "TCS":        [-0.006,  0.042, -0.014, -0.05, -0.28, -0.18],
    "INFY":       [-0.008,  0.040, -0.016, -0.06, -0.32, -0.20],
    "ITC":        [-0.006, -0.004, -0.010, -0.03, -0.01, -0.07],
    "TATAMOTORS": [-0.034, -0.022, -0.038, -0.14, -0.06, -0.28],
    "NIFTY50":    [-0.018, -0.019, -0.025, -0.16, -0.11, -0.20],
    "GOLD":       [ 0.014,  0.062, -0.015,  0.07,  0.04,  0.09],
    "BRENT":      [ 0.100,  0.015, -0.008, -0.03, -0.02, -0.18],
    "USDINR":     [ 0.016,  0.100,  0.006,  0.05,  0.03,  0.06],
}


def _generate_trading_dates(n_days: int, start: date = date(2023, 1, 2)) -> List[str]:
    dates: List[str] = []
    cur = start
    while len(dates) < n_days:
        if cur.weekday() < 5:
            dates.append(cur.isoformat())
        cur += timedelta(days=1)
    return dates


def _base_correlation_matrix(symbols: List[str]) -> np.ndarray:
    n = len(symbols)
    idx = {s: i for i, s in enumerate(symbols)}
    corr = np.eye(n)
    for i, a in enumerate(symbols):
        for j, b in enumerate(symbols):
            if i >= j:
                continue
            sa, sb = ASSET_MAP[a].sector, ASSET_MAP[b].sector
            if sa == sb and sa in ("Banking", "IT"):
                v = 0.65
            elif sa == sb and sa == "Energy":
                v = 0.45
            elif ASSET_MAP[a].asset_class in ("equity", "bank", "index") and ASSET_MAP[b].asset_class in ("equity", "bank", "index"):
                v = 0.32
            elif "GOLD" in (a, b):
                v = -0.14 if "USDINR" not in (a, b) else 0.42
            elif "USDINR" in (a, b):
                v = 0.35 if ("TCS" in (a, b) or "INFY" in (a, b) or "BRENT" in (a, b)) else -0.25
            else:
                v = 0.12
            corr[i, j] = corr[j, i] = v
    for src, dst, w, kind in ECONOMIC_EDGES:
        if src in idx and dst in idx and kind == "statistical":
            i, j = idx[src], idx[dst]
            corr[i, j] = corr[j, i] = w
    eigvals, eigvecs = np.linalg.eigh(corr)
    eigvals = np.maximum(eigvals, 0.04)
    psd = eigvecs @ np.diag(eigvals) @ eigvecs.T
    d = np.sqrt(np.diag(psd))
    return psd / np.outer(d, d)


def _generate_offline_dataset(n_days: int = 756, seed: int = 2026) -> Tuple[List[str], Dict[str, np.ndarray], np.ndarray]:
    """Deterministic synthetic sample dataset — ONLY used when CHRONOS_DATA_MODE=sample."""
    rng = np.random.default_rng(seed)
    dates = _generate_trading_dates(n_days)
    n = len(ALL_SYMBOLS)
    corr = _base_correlation_matrix(ALL_SYMBOLS)
    chol = np.linalg.cholesky(corr)

    annual_mu = np.array([a.annual_mu_assumption for a in ASSET_UNIVERSE])
    annual_vol = np.array([a.annual_vol_assumption for a in ASSET_UNIVERSE])
    daily_mu = annual_mu / 252.0
    daily_vol = annual_vol / math.sqrt(252.0)

    returns = np.zeros((n_days, n))
    vol_state = np.ones(n)
    idx = {s: i for i, s in enumerate(ALL_SYMBOLS)}

    for t in range(n_days):
        z = rng.standard_normal(n)
        chi = rng.chisquare(6.0)
        t_shocks = (z @ chol.T) / math.sqrt(chi / 6.0)

        regime_drift = np.zeros(n)
        regime_mult = 1.0
        if 160 <= t <= 185:
            regime_mult = 1.45
            for s in ("HDFCBANK", "ICICIBANK", "SBIN", "NIFTY50"):
                regime_drift[idx[s]] = -0.0045
        elif 360 <= t <= 395:
            regime_mult = 1.65
            regime_drift[idx["BRENT"]] = 0.009
            regime_drift[idx["USDINR"]] = 0.0022
            regime_drift[idx["GOLD"]] = 0.0025
            for s in ("TATAMOTORS", "SBIN", "HDFCBANK", "NIFTY50"):
                regime_drift[idx[s]] = -0.004
        elif 540 <= t <= 585:
            regime_mult = 1.5
            for s in ("TCS", "INFY"):
                regime_drift[idx[s]] = -0.0055
            regime_drift[idx["GOLD"]] = 0.002

        r = daily_mu + regime_drift + daily_vol * np.sqrt(vol_state) * regime_mult * t_shocks
        r = np.clip(r, -0.14, 0.14)
        returns[t] = r

        std_r = np.clip(r / np.maximum(daily_vol, 1e-6), -4.0, 4.0)
        vol_state = 0.08 + 0.10 * (std_r ** 2) + 0.82 * vol_state

    base_prices = {
        "HDFCBANK": 1620.0, "ICICIBANK": 920.0, "SBIN": 610.0,
        "RELIANCE": 2480.0, "ONGC": 165.0, "TCS": 3350.0, "INFY": 1520.0,
        "ITC": 345.0, "TATAMOTORS": 490.0, "NIFTY50": 18200.0,
        "GOLD": 56500.0, "BRENT": 6850.0, "USDINR": 81.8,
    }
    prices: Dict[str, np.ndarray] = {}
    for i, s in enumerate(ALL_SYMBOLS):
        p0 = base_prices[s]
        prices[s] = p0 * np.exp(np.cumsum(returns[:, i]))

    return dates, prices, returns


_CACHE_STATE: Dict[str, Any] = {
    "mode": None,
    "dates": None,
    "prices": None,
    "returns": None,
    "meta": None,
}


def _active_mode() -> str:
    return os.environ.get("CHRONOS_DATA_MODE", "real").strip().lower()


def reset_market_data_cache(force_refresh: bool = False) -> Dict[str, Any]:
    """Reload active market data (real cache/provider by default; sample only when explicitly selected)."""
    mode = _active_mode()
    if mode == "sample":
        dates, prices, returns = _generate_offline_dataset()
        meta = {
            "is_synthetic": True,
            "data_status": "Sample Workspace",
            "provider": "Offline Calibrated Sample (Seed 2026)",
            "provenance": "Offline calibrated multi-regime sample dataset (deterministic seed 2026; explicitly requested via CHRONOS_DATA_MODE=sample).",
            "fetched_at": None,
            "latest_observation_date": dates[-1],
            "is_stale": False,
            "coverage_note": f"{len(dates)} synthetic business days ({dates[0]} to {dates[-1]}). Not real market prices.",
            "warnings": ["Running in explicit sample mode (CHRONOS_DATA_MODE=sample)."],
            "notice": "SAMPLE WORKSPACE: Synthetic Student-t series generated offline for deterministic testing/demo only.",
        }
        _CACHE_STATE.update({"mode": mode, "dates": dates, "prices": prices, "returns": returns, "meta": meta})
        return meta

    allow_network = os.environ.get("CHRONOS_ALLOW_NETWORK_FETCH", "1").strip() != "0"
    payload = load_or_refresh_market_data(ALL_SYMBOLS, force_refresh=force_refresh, allow_network=allow_network)
    dates, prices, returns = payload_to_arrays(payload, ALL_SYMBOLS)
    meta = {
        "is_synthetic": False,
        "data_status": payload.get("data_status") or "Latest Available Close",
        "provider": payload.get("provider") or "Yahoo Finance Chart v8",
        "provenance": payload.get("provenance") or "Real historical market data from Yahoo Finance Chart v8.",
        "fetched_at": payload.get("fetched_at"),
        "latest_observation_date": dates[-1],
        "is_stale": bool(payload.get("is_stale", False)),
        "coverage_note": payload.get("coverage_note") or f"{len(dates)} aligned trading days ({dates[0]} to {dates[-1]}).",
        "warnings": list(payload.get("warnings") or []),
        "notice": (
            "REAL HISTORICAL MARKET DATA (EOD): Daily adjusted/close series via Yahoo Finance Chart v8. "
            "Not real-time streaming quotes. Stress scenarios and network contagion remain hypothetical models."
        ),
    }
    _CACHE_STATE.update({"mode": mode, "dates": dates, "prices": prices, "returns": returns, "meta": meta})
    return meta


def _ensure_loaded() -> None:
    mode = _active_mode()
    if _CACHE_STATE["mode"] != mode or _CACHE_STATE["dates"] is None:
        reset_market_data_cache(force_refresh=False)


def get_market_data() -> Tuple[List[str], Dict[str, np.ndarray], np.ndarray]:
    _ensure_loaded()
    return _CACHE_STATE["dates"], _CACHE_STATE["prices"], _CACHE_STATE["returns"]


def get_market_meta() -> Dict[str, Any]:
    _ensure_loaded()
    return dict(_CACHE_STATE["meta"])


def get_market_status() -> Dict[str, Any]:
    try:
        dates, _, _ = get_market_data()
        meta = get_market_meta()
        return {
            "data_status": meta["data_status"],
            "is_synthetic": meta["is_synthetic"],
            "is_stale": meta["is_stale"],
            "provider": meta["provider"],
            "fetched_at": meta["fetched_at"],
            "start_date": dates[0],
            "end_date": dates[-1],
            "latest_observation_date": dates[-1],
            "trading_days": len(dates),
            "coverage_note": meta["coverage_note"],
            "warnings": meta["warnings"],
            "optional_providers": optional_provider_status(),
        }
    except MarketDataUnavailableError as exc:
        return {
            "data_status": "Data Unavailable",
            "is_synthetic": False,
            "is_stale": True,
            "provider": "None (refresh failed)",
            "fetched_at": None,
            "start_date": None,
            "end_date": None,
            "latest_observation_date": None,
            "trading_days": 0,
            "coverage_note": "No cached real market data is currently available.",
            "warnings": [str(exc)],
            "optional_providers": optional_provider_status(),
        }


def get_latest_prices_inr() -> Dict[str, float]:
    """Return latest available price per asset converted to INR (USD futures * latest USDINR)."""
    _, prices, _ = get_market_data()
    fx = float(prices["USDINR"][-1]) if "USDINR" in prices else 1.0
    out: Dict[str, float] = {}
    for a in ASSET_UNIVERSE:
        raw = float(prices[a.symbol][-1])
        out[a.symbol] = raw * fx if a.currency == "USD" else raw
    return out


def compute_drawdowns(price_series: np.ndarray) -> np.ndarray:
    peak = np.maximum.accumulate(price_series)
    return (price_series - peak) / np.maximum(peak, 1e-9)


def compute_covariance(returns: np.ndarray, use_ledoit_wolf: bool = True) -> np.ndarray:
    if use_ledoit_wolf and returns.shape[0] >= 20:
        lw = LedoitWolf().fit(returns)
        cov = lw.covariance_
    else:
        cov = np.cov(returns, rowvar=False)
    cov = 0.5 * (cov + cov.T)
    eigvals, eigvecs = np.linalg.eigh(cov)
    eigvals = np.maximum(eigvals, 1e-9)
    return eigvecs @ np.diag(eigvals) @ eigvecs.T


def build_dataset_summary() -> DatasetSummary:
    dates, prices, returns = get_market_data()
    meta = get_market_meta()
    cov_daily = compute_covariance(returns, use_ledoit_wolf=True)
    cov_annual = cov_daily * 252.0
    d = np.sqrt(np.diag(cov_annual))
    corr = cov_annual / np.outer(d, d)

    ann_ret: Dict[str, float] = {}
    ann_vol: Dict[str, float] = {}
    mdd: Dict[str, float] = {}
    latest: Dict[str, float] = {}
    for i, s in enumerate(ALL_SYMBOLS):
        r = returns[:, i]
        ann_ret[s] = round(float(np.mean(r) * 252.0), 5)
        ann_vol[s] = round(float(np.std(r, ddof=1) * math.sqrt(252.0)), 5)
        mdd[s] = round(float(np.min(compute_drawdowns(prices[s]))), 5)
        latest[s] = round(float(prices[s][-1]), 2)

    return DatasetSummary(
        provenance=meta["provenance"],
        is_synthetic=meta["is_synthetic"],
        data_status=meta["data_status"],
        provider=meta["provider"],
        fetched_at=meta["fetched_at"],
        latest_observation_date=meta["latest_observation_date"],
        is_stale=meta["is_stale"],
        coverage_note=meta["coverage_note"],
        warnings=meta["warnings"],
        notice=meta["notice"],
        start_date=dates[0],
        end_date=dates[-1],
        trading_days=len(dates),
        assets=ASSET_UNIVERSE,
        dates=dates,
        prices={s: [round(float(v), 2) for v in prices[s]] for s in ALL_SYMBOLS},
        latest_prices=latest,
        annual_return=ann_ret,
        annual_vol=ann_vol,
        max_drawdown=mdd,
        correlation=[[round(float(x), 4) for x in row] for row in corr],
        covariance_annual=[[round(float(x), 6) for x in row] for row in cov_annual],
        symbols=ALL_SYMBOLS,
    )


def default_weights() -> Dict[str, float]:
    w = {a.symbol: a.default_weight for a in ASSET_UNIVERSE}
    total = sum(w.values())
    return {k: round(v / total, 6) for k, v in w.items()}


def normalize_weights(weights: Dict[str, float]) -> np.ndarray:
    arr = np.array([max(0.0, float(weights.get(s, 0.0))) for s in ALL_SYMBOLS], dtype=float)
    total = arr.sum()
    if total <= 0:
        d = default_weights()
        arr = np.array([d[s] for s in ALL_SYMBOLS], dtype=float)
    else:
        arr = arr / total
    return arr
