from __future__ import annotations
import numpy as np
from fastapi.testclient import TestClient
from app.data import ALL_SYMBOLS, build_dataset_summary, compute_covariance, default_weights, get_market_data
from app.simulation import run_simulation
from app.scenarios import run_scenario
from app.optimizer import optimize_portfolios
from app.backtest import run_backtest
from app.analyst import parse_natural_language_scenario
from app.schemas import (
    AnalystParseRequest,
    BacktestRequest,
    OptimizationRequest,
    ScenarioRequest,
    SimulationRequest,
)
from app.main import app


def test_data_summary_and_psd_cov():
    s = build_dataset_summary()
    assert len(s.symbols) == len(ALL_SYMBOLS)
    assert s.trading_days == 756
    assert s.is_synthetic is True
    _, _, rets = get_market_data()
    cov = compute_covariance(rets, use_ledoit_wolf=True)
    eigvals = np.linalg.eigvalsh(cov)
    assert np.all(eigvals > 0)


def test_simulation_reproducibility_and_var_cvar():
    w = default_weights()
    r1 = run_simulation(SimulationRequest(weights=w, n_paths=2000, horizon_days=126, model="student_t", seed=123))
    r2 = run_simulation(SimulationRequest(weights=w, n_paths=2000, horizon_days=126, model="student_t", seed=123))
    assert r1.var_95 == r2.var_95
    assert r1.cvar_95 == r2.cvar_95
    assert r1.cvar_95 >= r1.var_95
    assert r1.cvar_99 >= r1.var_99
    assert r1.var_99 >= r1.var_95

    g = run_simulation(SimulationRequest(weights=w, n_paths=1500, horizon_days=63, model="garch", seed=7))
    assert g.cvar_95 >= g.var_95


def test_scenario_contagion_and_bounds():
    sc = run_scenario(ScenarioRequest(scenario_id="combined_macro", weights=default_weights()))
    assert sc.is_hypothetical is True
    assert len(sc.contagion_timeline) == 5
    assert abs(sc.portfolio_total_pct - (sc.portfolio_first_order_pct + sc.portfolio_cascading_pct)) < 0.05


def test_optimizer_constraints_and_frontier():
    res = optimize_portfolios(OptimizationRequest(min_weight=0.0, max_weight=0.35))
    assert len(res.portfolios) >= 6
    assert len(res.efficient_frontier) >= 8
    for p in res.portfolios:
        total = sum(p.weights.values())
        assert abs(total - 1.0) < 0.01


def test_backtest_no_lookahead():
    bt = run_backtest(BacktestRequest(train_days=252, rebalance_days=21, transaction_cost_bps=10.0))
    assert bt.no_lookahead_verified is True
    assert len(bt.strategies) == 4
    assert len(bt.test_dates) > 10


def test_analyst_parse():
    res = parse_natural_language_scenario(
        AnalystParseRequest(prompt="Oil rises 40%, INR depreciates 10%, and interest rates rise 150 basis points.")
    )
    assert res.parsed_shocks.oil_pct == 40.0
    assert res.parsed_shocks.inrusd_pct == 10.0
    assert res.parsed_shocks.rate_bps == 150.0
    assert res.requires_review is True


def test_api_endpoints():
    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/data/summary").status_code == 200
    assert client.get("/api/scenarios/catalog").status_code == 200
    assert client.post("/api/scenarios/run", json={"scenario_id": "oil_shock"}).status_code == 200
