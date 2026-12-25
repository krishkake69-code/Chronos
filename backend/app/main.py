from __future__ import annotations
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .analyst import explain_results, parse_natural_language_scenario
from .backtest import run_backtest
from .data import build_dataset_summary, default_weights
from .db import list_runs, save_run
from .optimizer import optimize_portfolios
from .scenarios import SCENARIO_LIBRARY, run_scenario
from .schemas import (
    AnalystExplainRequest,
    AnalystExplainResponse,
    AnalystParseRequest,
    AnalystParseResponse,
    BacktestRequest,
    BacktestResponse,
    DatasetSummary,
    OptimizationRequest,
    OptimizationResponse,
    ScenarioRequest,
    ScenarioResponse,
    SimulationRequest,
    SimulationResponse,
)
from .simulation import run_simulation

app = FastAPI(
    title="CHRONOS — Financial Digital Twin & Systemic Risk Intelligence",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "chronos-api", "version": "1.0.0"}


@app.get("/api/data/summary", response_model=DatasetSummary)
def data_summary():
    return build_dataset_summary()


@app.get("/api/portfolio/default")
def get_default_portfolio():
    return {"weights": default_weights()}


@app.get("/api/scenarios/catalog")
def scenario_catalog():
    return [
        {
            "id": sid,
            "name": meta["name"],
            "description": meta["description"],
            "shocks": meta["shocks"].model_dump(),  # type: ignore[union-attr]
        }
        for sid, meta in SCENARIO_LIBRARY.items()
    ]


@app.post("/api/simulate", response_model=SimulationResponse)
def simulate(req: SimulationRequest):
    res = run_simulation(req)
    save_run("simulation", f"{req.model} {req.n_paths}p {req.horizon_days}d", {"var_95": res.var_95, "cvar_95": res.cvar_95})
    return res


@app.post("/api/scenarios/run", response_model=ScenarioResponse)
def execute_scenario(req: ScenarioRequest):
    res = run_scenario(req)
    save_run("scenario", res.name, {"total_pct": res.portfolio_total_pct})
    return res


@app.post("/api/optimize", response_model=OptimizationResponse)
def optimize(req: OptimizationRequest):
    res = optimize_portfolios(req)
    save_run("optimization", f"max_w={req.max_weight}", {"portfolios": len(res.portfolios)})
    return res


@app.post("/api/backtest", response_model=BacktestResponse)
def backtest(req: BacktestRequest):
    return run_backtest(req)


@app.post("/api/analyst/parse", response_model=AnalystParseResponse)
def analyst_parse(req: AnalystParseRequest):
    return parse_natural_language_scenario(req)


@app.post("/api/analyst/explain", response_model=AnalystExplainResponse)
def analyst_explain(req: AnalystExplainRequest):
    return explain_results(req)


@app.get("/api/runs")
def recent_runs():
    return {"runs": list_runs(15)}
