from __future__ import annotations
import math
from typing import Dict, List
import numpy as np
from scipy.optimize import minimize
from .data import ALL_SYMBOLS, compute_covariance, default_weights, get_market_data, normalize_weights
from .scenarios import run_scenario
from .schemas import OptimizationRequest, OptimizationResponse, PortfolioProfile, ScenarioRequest


def _portfolio_stats(
    w: np.ndarray,
    mu_ann: np.ndarray,
    cov_ann: np.ndarray,
    returns_daily: np.ndarray,
    rf: float,
    cur_w: np.ndarray,
    tx_bps: float,
) -> Dict[str, float]:
    exp_ret = float(w @ mu_ann)
    vol = math.sqrt(max(float(w @ cov_ann @ w), 1e-10))
    sharpe = (exp_ret - rf) / max(vol, 1e-6)
    port_daily = returns_daily @ w
    # Historical annualized 95% VaR/CVaR scaled from daily distribution
    losses_daily = -port_daily
    q95 = float(np.quantile(losses_daily, 0.95))
    tail = losses_daily[losses_daily >= q95]
    cvar95 = float(np.mean(tail)) if len(tail) else q95
    wealth = np.exp(np.cumsum(port_daily))
    peak = np.maximum.accumulate(wealth)
    mdd = float(np.min((wealth - peak) / np.maximum(peak, 1e-9)))
    turnover = float(np.sum(np.abs(w - cur_w)))
    tx_cost = turnover * (tx_bps / 10000.0)
    return {
        "exp_ret": exp_ret,
        "vol": vol,
        "sharpe": sharpe,
        "var95_ann": q95 * math.sqrt(252.0),
        "cvar95_ann": cvar95 * math.sqrt(252.0),
        "mdd": mdd,
        "turnover": turnover,
        "tx_cost": tx_cost,
    }


def _solve_portfolio(
    obj_fn,
    n: int,
    min_w: float,
    max_w: float,
    x0: np.ndarray,
) -> tuple[np.ndarray, bool, str]:
    bounds = [(min_w, max_w) for _ in range(n)]
    cons = [{"type": "eq", "fun": lambda w: np.sum(w) - 1.0}]
    res = minimize(obj_fn, x0=x0, method="SLSQP", bounds=bounds, constraints=cons, options={"maxiter": 400, "ftol": 1e-9})
    if not res.success or not np.isfinite(res.x).all():
        return x0, False, f"Optimizer fallback: {res.message}"
    w = np.clip(res.x, min_w, max_w)
    w = w / np.sum(w)
    return w, True, ""


def optimize_portfolios(req: OptimizationRequest) -> OptimizationResponse:
    _, _, returns = get_market_data()
    symbols = ALL_SYMBOLS
    n = len(symbols)
    warnings: List[str] = []

    if req.min_weight * n > 1.0 + 1e-6 or req.max_weight * n < 1.0 - 1e-6:
        warnings.append("Requested weight bounds are infeasible for a fully invested portfolio; relaxing bounds automatically.")
        min_w = 0.0
        max_w = max(1.0 / n + 0.05, min(1.0, req.max_weight))
    else:
        min_w = req.min_weight
        max_w = req.max_weight

    mu_ann = np.mean(returns, axis=0) * 252.0
    cov_sample = compute_covariance(returns, use_ledoit_wolf=False) * 252.0
    cov_lw = compute_covariance(returns, use_ledoit_wolf=True) * 252.0

    cur_w = normalize_weights(req.current_weights or default_weights())
    ew = np.full(n, 1.0 / n)

    # 1. Min-Variance (sample cov)
    w_minvar, f_mv, n_mv = _solve_portfolio(
        lambda w: float(w @ cov_sample @ w), n, min_w, max_w, ew
    )

    # 2. Max-Sharpe (sample cov)
    w_maxsh, f_ms, n_ms = _solve_portfolio(
        lambda w: -((float(w @ mu_ann) - req.risk_free_rate) / max(math.sqrt(max(float(w @ cov_sample @ w), 1e-10)), 1e-6)),
        n, min_w, max_w, ew,
    )

    # 3. Markowitz Mean-Variance (risk aversion lambda=3.0)
    w_mkz, f_mk, n_mk = _solve_portfolio(
        lambda w: 3.0 * float(w @ cov_sample @ w) - float(w @ mu_ann),
        n, min_w, max_w, ew,
    )

    # 4. CVaR Minimization (smooth 95% tail loss approximation on historical returns)
    def smooth_cvar(w: np.ndarray) -> float:
        losses = -(returns @ w)
        q = float(np.quantile(losses, 0.95))
        excess = np.maximum(0.0, losses - q)
        return q + float(np.mean(excess)) / 0.05 + 0.002 * float(np.sum(w * w))

    w_cvar, f_cv, n_cv = _solve_portfolio(smooth_cvar, n, min_w, max_w, w_minvar)

    # 5. Robust Ledoit-Wolf Risk-Adjusted Sharpe
    w_robust, f_rb, n_rb = _solve_portfolio(
        lambda w: -((float(w @ mu_ann) - req.risk_free_rate) / max(math.sqrt(max(float(w @ cov_lw @ w), 1e-10)), 1e-6)) + 0.15 * float(np.sum((w - ew) ** 2)),
        n, min_w, max_w, ew,
    )

    specs = [
        ("current", "Current Portfolio", cur_w, True, "Baseline input allocation"),
        ("equal_weight", "Equal Weight (1/N)", ew, True, "Diversified naive benchmark"),
        ("min_variance", "Minimum Variance", w_minvar, f_mv, n_mv or "Lowest sample portfolio variance"),
        ("markowitz", "Markowitz Mean-Variance", w_mkz, f_mk, n_mk or "Risk-aversion balanced (λ=3.0)"),
        ("max_sharpe", "Maximum Sharpe", w_maxsh, f_ms, n_ms or "Highest excess return per unit volatility"),
        ("cvar_min", "CVaR Minimization (95%)", w_cvar, f_cv, n_cv or "Tail-loss minimizing allocation"),
        ("robust_lw", "Robust Ledoit-Wolf", w_robust, f_rb, n_rb or "Shrinkage covariance + L2 diversification"),
    ]

    profiles: List[PortfolioProfile] = []
    for pid, name, w_vec, feasible, note in specs:
        st = _portfolio_stats(w_vec, mu_ann, cov_lw, returns, req.risk_free_rate, cur_w, req.transaction_cost_bps)
        profiles.append(PortfolioProfile(
            id=pid,
            name=name,
            weights={symbols[i]: round(float(w_vec[i]), 4) for i in range(n)},
            expected_return_annual=round(st["exp_ret"], 4),
            volatility_annual=round(st["vol"], 4),
            sharpe_ratio=round(st["sharpe"], 3),
            var_95_annual=round(st["var95_ann"], 4),
            cvar_95_annual=round(st["cvar95_ann"], 4),
            max_drawdown_est=round(st["mdd"], 4),
            turnover=round(st["turnover"], 4),
            tx_cost_pct=round(st["tx_cost"] * 100.0, 3),
            feasible=feasible,
            note=note,
        ))

    # Efficient frontier (14 risk-aversion points)
    frontier: List[Dict[str, float]] = []
    for lam in np.geomspace(0.35, 18.0, 14):
        w_f, ok, _ = _solve_portfolio(lambda w, l=lam: float(l) * float(w @ cov_lw @ w) - float(w @ mu_ann), n, min_w, max_w, ew)
        if ok:
            er = float(w_f @ mu_ann)
            vl = math.sqrt(max(float(w_f @ cov_lw @ w_f), 1e-10))
            frontier.append({
                "volatility": round(vl, 4),
                "expected_return": round(er, 4),
                "sharpe": round((er - req.risk_free_rate) / max(vl, 1e-6), 3),
            })
    frontier.sort(key=lambda p: p["volatility"])

    # Compare key portfolios under identical stress scenarios
    compare_scenarios = ["combined_macro", "oil_shock", "banking_crisis", "tech_collapse"]
    scenario_cmp: List[Dict[str, object]] = []
    for sid in compare_scenarios:
        row: Dict[str, object] = {"scenario_id": sid}
        for p in profiles:
            if p.id in ("current", "equal_weight", "max_sharpe", "cvar_min", "robust_lw"):
                sc = run_scenario(ScenarioRequest(scenario_id=sid, weights=p.weights))
                row[p.id] = sc.portfolio_total_pct
                row["scenario_name"] = sc.name
        scenario_cmp.append(row)

    return OptimizationResponse(
        symbols=symbols,
        portfolios=profiles,
        efficient_frontier=frontier,
        constraints={
            "min_weight": min_w,
            "max_weight": max_w,
            "risk_free_rate": req.risk_free_rate,
            "transaction_cost_bps": req.transaction_cost_bps,
            "budget": 1.0,
        },
        scenario_comparison=scenario_cmp,
        warnings=warnings,
    )
