from __future__ import annotations
import os
import secrets
from typing import Dict
from urllib.parse import quote

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse

from .analyst import explain_results, parse_natural_language_scenario
from .auth import (
    build_google_auth_url,
    clear_session_cookie,
    exchange_code_for_tokens,
    generate_pkce_pair,
    get_oauth_config,
    get_optional_session,
    is_google_oauth_configured,
    logout_session,
    require_authenticated_session,
    require_csrf,
    set_session_cookie,
    verify_google_id_token,
)
from .backtest import run_backtest
from .data import ALL_SYMBOLS, build_dataset_summary, default_weights
from .db import (
    consume_oauth_state,
    create_oauth_state,
    create_portfolio,
    create_saved_scenario,
    create_session,
    create_simulation_history,
    delete_portfolio,
    delete_saved_scenario,
    delete_user_account,
    duplicate_portfolio,
    export_user_data,
    get_workspace,
    init_db,
    list_runs,
    save_run,
    update_portfolio,
    update_user_preferences,
    upsert_google_user,
)
from .optimizer import optimize_portfolios
from .scenarios import SCENARIO_LIBRARY, run_scenario
from .schemas import (
    AnalystExplainRequest,
    AnalystExplainResponse,
    AnalystParseRequest,
    AnalystParseResponse,
    AuthStatusResponse,
    BacktestRequest,
    BacktestResponse,
    DatasetSummary,
    OptimizationRequest,
    OptimizationResponse,
    PortfolioCreateRequest,
    PortfolioUpdateRequest,
    SavedPortfolio,
    SavedScenario,
    SavedScenarioCreateRequest,
    ScenarioRequest,
    ScenarioResponse,
    SimulationHistoryCreateRequest,
    SimulationHistoryItem,
    SimulationRequest,
    SimulationResponse,
    UserPreferences,
    UserPreferencesUpdate,
    WorkspaceResponse,
)
from .simulation import run_simulation

app = FastAPI(
    title="CHRONOS — Financial Digital Twin & Systemic Risk Intelligence",
    version="1.5.0",
)

init_db()


def _allowed_origins() -> list[str]:
    env_origins = os.environ.get("CORS_ORIGINS", "").strip()
    if env_origins:
        return [o.strip().rstrip("/") for o in env_origins.split(",") if o.strip()]
    frontend = get_oauth_config()["frontend_url"]
    origins = {frontend, "http://localhost:5173", "http://127.0.0.1:5173"}
    return sorted(origins)


app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)


def _validate_and_normalize_weights(raw: Dict[str, float]) -> Dict[str, float]:
    allowed = set(ALL_SYMBOLS)
    filtered = {}
    for k, v in raw.items():
        if k not in allowed:
            raise HTTPException(status_code=400, detail=f"Unknown asset symbol: {k}")
        val = float(v)
        if val < 0 or val > 1000:
            raise HTTPException(status_code=400, detail=f"Invalid weight for {k}")
        if val > 0:
            filtered[k] = val
    total = sum(filtered.values())
    if total <= 0:
        raise HTTPException(status_code=400, detail="Portfolio weights must sum to a positive value.")
    return {s: round(filtered.get(s, 0.0) / total, 6) for s in ALL_SYMBOLS}


# --- Public Health & Quantitative Research Endpoints ---

@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": "chronos-api",
        "version": "1.5.0",
        "oauth_configured": is_google_oauth_configured(),
    }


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


# --- Authentication & Google OAuth 2.0 / OIDC (PKCE S256) ---

@app.get("/api/auth/status", response_model=AuthStatusResponse)
def auth_status(request: Request):
    configured = is_google_oauth_configured()
    auth_data = get_optional_session(request)
    if not auth_data:
        return AuthStatusResponse(configured=configured, authenticated=False, user=None, csrf_token=None)
    return AuthStatusResponse(
        configured=configured,
        authenticated=True,
        user=auth_data["user"],
        csrf_token=auth_data["session"]["csrf_token"],
    )


@app.get("/api/auth/google/start")
def google_oauth_start():
    if not is_google_oauth_configured():
        raise HTTPException(
            status_code=503,
            detail="Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.",
        )
    verifier, challenge = generate_pkce_pair()
    nonce = secrets.token_urlsafe(24)
    state = create_oauth_state(code_verifier=verifier, nonce=nonce, redirect_to="/")
    auth_url = build_google_auth_url(state=state, nonce=nonce, code_challenge=challenge)
    return RedirectResponse(url=auth_url, status_code=302)


@app.get("/api/auth/google/callback")
def google_oauth_callback(
    code: str = Query(default=""),
    state: str = Query(default=""),
    error: str = Query(default=""),
):
    cfg = get_oauth_config()
    frontend = cfg["frontend_url"]
    if error:
        safe_err = "cancelled" if error == "access_denied" else "oauth_error"
        return RedirectResponse(url=f"{frontend}/?auth_error={quote(safe_err)}", status_code=302)

    if not code or not state:
        return RedirectResponse(url=f"{frontend}/?auth_error=missing_parameters", status_code=302)

    if not is_google_oauth_configured():
        return RedirectResponse(url=f"{frontend}/?auth_error=not_configured", status_code=302)

    state_record = consume_oauth_state(state)
    if not state_record:
        return RedirectResponse(url=f"{frontend}/?auth_error=invalid_state", status_code=302)

    try:
        tokens = exchange_code_for_tokens(code=code, code_verifier=state_record["code_verifier"])
        id_token = tokens.get("id_token", "")
        claims = verify_google_id_token(
            id_token=id_token,
            expected_nonce=state_record["nonce"],
            expected_audience=cfg["client_id"],
        )
    except Exception:
        return RedirectResponse(url=f"{frontend}/?auth_error=verification_failed", status_code=302)

    user = upsert_google_user(
        google_sub=claims["sub"],
        email=claims.get("email", ""),
        name=claims.get("name", ""),
        picture=claims.get("picture", ""),
    )
    session = create_session(user["id"])
    resp = RedirectResponse(url=f"{frontend}/?auth=success", status_code=302)
    set_session_cookie(resp, session["id"])
    return resp


@app.post("/api/auth/logout")
def auth_logout(request: Request, response: Response, auth_data: dict = Depends(require_authenticated_session)):
    require_csrf(request, auth_data)
    logout_session(request, response)
    return {"ok": True}


# --- Account Management & Authenticated Audit ---

@app.get("/api/runs")
def recent_runs(auth_data: dict = Depends(require_authenticated_session)):
    return {"runs": list_runs(15)}


@app.get("/api/account/export")
def account_export(auth_data: dict = Depends(require_authenticated_session)):
    exported = export_user_data(auth_data["user"]["id"])
    if not exported:
        raise HTTPException(status_code=404, detail="Account not found.")
    return JSONResponse(content=exported)


@app.delete("/api/account")
def account_delete(request: Request, response: Response, auth_data: dict = Depends(require_authenticated_session)):
    require_csrf(request, auth_data)
    deleted = delete_user_account(auth_data["user"]["id"])
    clear_session_cookie(response)
    if not deleted:
        raise HTTPException(status_code=404, detail="Account not found.")
    return {"ok": True, "deleted": True}


# --- Private Multi-User Workspace (strictly authorized via session user_id) ---

@app.get("/api/workspace", response_model=WorkspaceResponse)
def workspace_get(auth_data: dict = Depends(require_authenticated_session)):
    return get_workspace(auth_data["user"]["id"])


@app.post("/api/workspace/portfolios", response_model=SavedPortfolio, status_code=201)
def workspace_create_portfolio(
    req: PortfolioCreateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    if req.clone_sample or not req.weights:
        weights = default_weights()
    else:
        weights = _validate_and_normalize_weights(req.weights)
    try:
        return create_portfolio(
            user_id=auth_data["user"]["id"],
            name=req.name,
            description=req.description,
            weights=weights,
            set_active=req.set_active,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/workspace/portfolios/{portfolio_id}", response_model=SavedPortfolio)
def workspace_update_portfolio(
    portfolio_id: str,
    req: PortfolioUpdateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    norm_weights = _validate_and_normalize_weights(req.weights) if req.weights is not None else None
    updated = update_portfolio(
        user_id=auth_data["user"]["id"],
        portfolio_id=portfolio_id,
        name=req.name,
        description=req.description,
        weights=norm_weights,
        is_active=req.is_active,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Portfolio not found.")
    return updated


@app.post("/api/workspace/portfolios/{portfolio_id}/duplicate", response_model=SavedPortfolio, status_code=201)
def workspace_duplicate_portfolio(
    portfolio_id: str,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    try:
        dup = duplicate_portfolio(user_id=auth_data["user"]["id"], portfolio_id=portfolio_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not dup:
        raise HTTPException(status_code=404, detail="Portfolio not found.")
    return dup


@app.delete("/api/workspace/portfolios/{portfolio_id}")
def workspace_delete_portfolio(
    portfolio_id: str,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    if not delete_portfolio(user_id=auth_data["user"]["id"], portfolio_id=portfolio_id):
        raise HTTPException(status_code=404, detail="Portfolio not found.")
    return {"ok": True}


@app.post("/api/workspace/scenarios", response_model=SavedScenario, status_code=201)
def workspace_save_scenario(
    req: SavedScenarioCreateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    try:
        return create_saved_scenario(
            user_id=auth_data["user"]["id"],
            name=req.name,
            scenario_id=req.scenario_id,
            shocks=req.shocks.model_dump(),
            last_result=req.last_result,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/workspace/scenarios/{scenario_id}")
def workspace_delete_scenario(
    scenario_id: str,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    if not delete_saved_scenario(user_id=auth_data["user"]["id"], scenario_record_id=scenario_id):
        raise HTTPException(status_code=404, detail="Saved scenario not found.")
    return {"ok": True}


@app.post("/api/workspace/simulations", response_model=SimulationHistoryItem, status_code=201)
def workspace_save_simulation(
    req: SimulationHistoryCreateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    return create_simulation_history(
        user_id=auth_data["user"]["id"],
        model=req.model,
        n_paths=req.n_paths,
        horizon_days=req.horizon_days,
        seed=req.seed,
        portfolio_name=req.portfolio_name,
        summary=req.summary,
    )


@app.patch("/api/workspace/preferences", response_model=UserPreferences)
def workspace_update_preferences(
    req: UserPreferencesUpdate,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    return update_user_preferences(
        user_id=auth_data["user"]["id"],
        default_model=req.default_model,
        default_horizon=req.default_horizon,
        last_module=req.last_module,
    )
