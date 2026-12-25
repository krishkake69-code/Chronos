from __future__ import annotations
import math
from typing import Dict, List, Tuple
import numpy as np
from scipy.optimize import minimize
from .data import ALL_SYMBOLS, compute_covariance, get_market_data, normalize_weights
from .schemas import SimulationRequest, SimulationResponse


def fit_garch11(returns_1d: np.ndarray) -> Tuple[Dict[str, float], bool]:
    """MLE GARCH(1,1) with variance targeting & documented fallback."""
    r = returns_1d - np.mean(returns_1d)
    var0 = float(np.var(r))
    if var0 < 1e-10 or len(r) < 60:
        return {"omega": var0 * 0.08, "alpha": 0.08, "beta": 0.84, "vol_annual": math.sqrt(var0 * 252.0)}, True

    def neg_log_lik(params: np.ndarray) -> float:
        alpha, beta = params
        if alpha <= 1e-4 or beta <= 1e-4 or alpha + beta >= 0.995:
            return 1e12
        omega = var0 * (1.0 - alpha - beta)
        h = var0
        nll = 0.0
        for t in range(len(r)):
            if h <= 1e-12:
                return 1e12
            nll += 0.5 * (math.log(2.0 * math.pi * h) + (r[t] * r[t]) / h)
            h = omega + alpha * (r[t] * r[t]) + beta * h
        return nll

    res = minimize(neg_log_lik, x0=np.array([0.07, 0.86]), method="L-BFGS-B", bounds=[(0.01, 0.25), (0.50, 0.97)])
    if not res.success or float(res.x[0] + res.x[1]) >= 0.995:
        return {"omega": round(var0 * 0.08, 8), "alpha": 0.08, "beta": 0.84, "vol_annual": round(math.sqrt(var0 * 252.0), 4)}, True

    alpha, beta = float(res.x[0]), float(res.x[1])
    omega = var0 * (1.0 - alpha - beta)
    # Forecast next-day conditional variance
    h = var0
    for val in r[-60:]:
        h = omega + alpha * (val * val) + beta * h
    return {
        "omega": round(omega, 8),
        "alpha": round(alpha, 4),
        "beta": round(beta, 4),
        "vol_annual": round(math.sqrt(max(h, var0 * 0.25) * 252.0), 4),
    }, False


def _calc_var_cvar(losses: np.ndarray, alpha: float) -> Tuple[float, float]:
    """Positive values represent loss magnitude (e.g. 0.12 = 12% loss)."""
    q = float(np.quantile(losses, alpha))
    tail = losses[losses >= q]
    cvar = float(np.mean(tail)) if len(tail) > 0 else q
    return q, cvar


def run_simulation(req: SimulationRequest) -> SimulationResponse:
    _, _, returns = get_market_data()
    w = normalize_weights(req.weights)
    rng = np.random.default_rng(req.seed)

    cov_daily = compute_covariance(returns, use_ledoit_wolf=req.use_ledoit_wolf)
    mu_daily = np.mean(returns, axis=0)
    n_assets = len(ALL_SYMBOLS)

    garch_params: Dict[str, Dict[str, float]] = {}
    garch_fallback = False
    warnings: List[str] = []

    if req.model == "garch":
        port_ret_hist = returns @ w
        gp, fb = fit_garch11(port_ret_hist)
        garch_params["PORTFOLIO"] = gp
        garch_fallback = fb
        if fb:
            warnings.append("GARCH(1,1) MLE fell back to variance-targeted defaults (alpha=0.08, beta=0.84).")

    # Decompose portfolio moments from multivariate distribution
    port_mu_daily = float(w @ mu_daily)
    port_var_daily = float(w @ cov_daily @ w)
    port_vol_daily = math.sqrt(max(port_var_daily, 1e-10))

    # Vectorized correlated asset-level simulation for terminal & risk decomposition
    # Using Cholesky on daily covariance matrix
    chol = np.linalg.cholesky(cov_daily)
    n_paths = req.n_paths
    horizon = req.horizon_days

    # Generate pathwise portfolio log-returns (memory-friendly chunks for 10k x 252)
    sample_days = np.linspace(0, horizon, num=min(42, horizon + 1), dtype=int)
    sample_days = np.unique(sample_days)
    if sample_days[-1] != horizon:
        sample_days = np.append(sample_days, horizon)
    day_to_col = {int(d): i for i, d in enumerate(sample_days)}

    port_paths = np.ones((n_paths, len(sample_days)), dtype=np.float64)
    running_max = np.ones(n_paths, dtype=np.float64)
    max_dd = np.zeros(n_paths, dtype=np.float64)
    cum_log = np.zeros(n_paths, dtype=np.float64)

    # Track terminal asset returns for Euler risk contribution
    asset_terminal_log = np.zeros((n_paths, n_assets), dtype=np.float32)

    if req.model == "garch":
        gp = garch_params["PORTFOLIO"]
        alpha, beta, omega = gp["alpha"], gp["beta"], gp["omega"]
        h = np.full(n_paths, port_var_daily, dtype=np.float64)
        for day in range(1, horizon + 1):
            z = rng.standard_normal(n_paths)
            r_p = port_mu_daily + np.sqrt(np.maximum(h, 1e-10)) * z
            r_p = np.clip(r_p, -0.35, 0.35)
            h = omega + alpha * (r_p * r_p) + beta * h
            cum_log += r_p
            val = np.exp(cum_log)
            running_max = np.maximum(running_max, val)
            dd = (val - running_max) / np.maximum(running_max, 1e-9)
            max_dd = np.minimum(max_dd, dd)
            if day in day_to_col:
                port_paths[:, day_to_col[day]] = val
        # Analytical Euler risk contributions for GARCH baseline
        marg = (cov_daily @ w) / max(port_vol_daily, 1e-10)
        rc_raw = w * marg
        rc_sum = float(np.sum(rc_raw)) or 1.0
        risk_contrib = {ALL_SYMBOLS[i]: round(float(rc_raw[i] / rc_sum), 4) for i in range(n_assets)}
    else:
        # Process correlated asset shocks directly for GBM or Student-t
        drift = mu_daily - 0.5 * np.diag(cov_daily)
        # Use antithetic variates on half-batches for variance reduction
        half = n_paths // 2
        rem = n_paths - half
        for day in range(1, horizon + 1):
            z_half = rng.standard_normal((half, n_assets))
            if rem == half:
                z = np.vstack([z_half, -z_half])
            else:
                z = np.vstack([z_half, -z_half, rng.standard_normal((1, n_assets))])
            if req.model == "student_t":
                chi = rng.chisquare(req.df_t, size=n_paths)
                scale = np.sqrt((req.df_t - 2.0) / np.maximum(chi, 1e-6))[:, None]
                shocks = (z @ chol.T) * scale
            else:
                shocks = z @ chol.T
            step_r = drift + shocks
            r_p = step_r @ w
            cum_log += r_p
            val = np.exp(cum_log)
            running_max = np.maximum(running_max, val)
            dd = (val - running_max) / np.maximum(running_max, 1e-9)
            max_dd = np.minimum(max_dd, dd)
            if day in day_to_col:
                port_paths[:, day_to_col[day]] = val
            asset_terminal_log += step_r.astype(np.float32)

        # Euler risk contribution from simulated covariance
        port_term = asset_terminal_log @ w
        port_std_term = float(np.std(port_term)) or 1e-8
        rc_raw = np.zeros(n_assets)
        for i in range(n_assets):
            cov_i = float(np.cov(asset_terminal_log[:, i], port_term)[0, 1])
            rc_raw[i] = w[i] * cov_i / (port_std_term ** 2)
        rc_sum = float(np.sum(np.abs(rc_raw))) or 1.0
        risk_contrib = {ALL_SYMBOLS[i]: round(float(rc_raw[i] / rc_sum), 4) for i in range(n_assets)}

    terminal_returns = port_paths[:, -1] - 1.0
    losses = -terminal_returns

    var_95, cvar_95 = _calc_var_cvar(losses, 0.95)
    var_99, cvar_99 = _calc_var_cvar(losses, 0.99)

    scale_ann = 252.0 / horizon
    exp_ret_ann = float(np.mean(terminal_returns) * scale_ann)
    vol_ann = float(np.std(terminal_returns) * math.sqrt(scale_ann))
    sharpe = (exp_ret_ann - req.risk_free_rate) / max(vol_ann, 1e-6)

    pct_keys = ["p5", "p10", "p25", "p50", "p75", "p90", "p95"]
    pct_vals = [5, 10, 25, 50, 75, 90, 95]
    bands: Dict[str, List[float]] = {}
    for k, q in zip(pct_keys, pct_vals):
        bands[k] = [round(float(v), 4) for v in np.percentile(port_paths, q, axis=0)]

    counts, edges = np.histogram(np.clip(terminal_returns, -0.8, 1.4), bins=28)
    centers = 0.5 * (edges[:-1] + edges[1:])

    return SimulationResponse(
        model=req.model,
        n_paths=n_paths,
        horizon_days=horizon,
        seed=req.seed,
        use_ledoit_wolf=req.use_ledoit_wolf,
        expected_return_annual=round(exp_ret_ann, 4),
        volatility_annual=round(vol_ann, 4),
        sharpe_ratio=round(sharpe, 3),
        var_95=round(var_95, 4),
        var_99=round(var_99, 4),
        cvar_95=round(cvar_95, 4),
        cvar_99=round(cvar_99, 4),
        max_drawdown_median=round(float(np.median(max_dd)), 4),
        max_drawdown_p95=round(float(np.quantile(max_dd, 0.05)), 4),
        prob_loss=round(float(np.mean(terminal_returns < 0.0)), 4),
        terminal_return_mean=round(float(np.mean(terminal_returns)), 4),
        terminal_return_std=round(float(np.std(terminal_returns)), 4),
        percentile_days=[int(d) for d in sample_days],
        percentile_bands=bands,
        histogram_bins=[round(float(b), 4) for b in centers],
        histogram_counts=[int(c) for c in counts],
        risk_contributions=risk_contrib,
        garch_params=garch_params or None,
        garch_fallback_used=garch_fallback,
        warnings=warnings,
    )
