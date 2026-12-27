from __future__ import annotations
import os
import re
import secrets
from typing import Dict, Optional
from urllib.parse import quote

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse

from .analyst import explain_results, parse_natural_language_scenario
from .auth import (
    DUMMY_PASSWORD_HASH,
    build_google_auth_url,
    clear_session_cookie,
    exchange_code_for_tokens,
    generate_pkce_pair,
    get_oauth_config,
    get_optional_session,
    hash_password,
    is_email_delivery_configured,
    is_google_oauth_configured,
    logout_session,
    require_authenticated_session,
    require_csrf,
    send_transactional_email,
    set_session_cookie,
    validate_password_strength,
    verify_google_id_token,
    verify_password,
)
from .backtest import run_backtest
from .data import (
    ALL_SYMBOLS,
    build_dataset_summary,
    default_weights,
    get_latest_prices_inr,
    get_market_status,
    reset_market_data_cache,
)
from .market_data import MarketDataUnavailableError, load_or_refresh_global_cues
from .db import (
    add_watchlist_item,
    check_rate_limit,
    consume_auth_token,
    consume_oauth_state,
    consume_pending_google_link,
    create_auth_token,
    create_email_user,
    create_oauth_state,
    create_optimization_history,
    create_pending_google_link,
    create_portfolio,
    create_saved_scenario,
    create_session,
    create_simulation_history,
    delete_all_user_sessions,
    delete_portfolio,
    delete_saved_scenario,
    delete_user_account,
    duplicate_portfolio,
    export_user_data,
    find_user_by_email,
    find_user_by_google_sub,
    find_user_by_id,
    find_user_raw_by_id,
    get_workspace,
    init_db,
    link_google_identity,
    list_runs,
    mark_email_verified,
    remove_watchlist_item,
    save_run,
    set_user_password,
    update_onboarding_status,
    update_portfolio,
    update_user_preferences,
    update_user_profile,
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
    ChangePasswordRequest,
    DatasetSummary,
    DeleteAccountRequest,
    ForgotPasswordRequest,
    GlobalCuesResponse,
    HoldingInput,
    LinkGoogleRequest,
    LoginRequest,
    MarketStatusResponse,
    OnboardingUpdateRequest,
    OptimizationHistoryCreateRequest,
    OptimizationHistoryItem,
    OptimizationRequest,
    OptimizationResponse,
    PortfolioCreateRequest,
    PortfolioUpdateRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SavedPortfolio,
    SavedScenario,
    SavedScenarioCreateRequest,
    ScenarioRequest,
    ScenarioResponse,
    SimulationHistoryCreateRequest,
    SimulationHistoryItem,
    SimulationRequest,
    SimulationResponse,
    UpdateProfileRequest,
    UserPreferences,
    UserPreferencesUpdate,
    VerifyEmailRequest,
    WatchlistAddRequest,
    WatchlistItem,
    WorkspaceResponse,
)
from .simulation import run_simulation

app = FastAPI(
    title="CHRONOS — Financial Digital Twin & Systemic Risk Intelligence",
    version="1.6.0",
)

init_db()

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _allowed_origins() -> list[str]:
    env_origins = os.environ.get("CORS_ORIGINS", "").strip()
    if env_origins:
        return [o.strip().rstrip("/") for o in env_origins.split(",") if o.strip()]
    frontend = get_oauth_config()["frontend_url"]
    return sorted({frontend, "http://localhost:5173", "http://127.0.0.1:5173"})


app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)


def _client_ip(request: Request) -> str:
    return request.headers.get("CF-Connecting-IP") or (request.client.host if request.client else "unknown")


def _enforce_rate_limit(request: Request, action: str, limit: int, window_seconds: int = 300) -> None:
    ip = _client_ip(request)
    if not check_rate_limit(f"{action}:{ip}", limit=limit, window_seconds=window_seconds):
        raise HTTPException(status_code=429, detail="Too many requests. Please wait a few minutes and try again.")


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


def _resolve_holdings_and_weights(
    holdings: Optional[list[HoldingInput]],
    raw_weights: Optional[Dict[str, float]],
    clone_sample: bool = False,
) -> tuple[list[Dict[str, object]], Dict[str, float]]:
    allowed = set(ALL_SYMBOLS)
    if clone_sample:
        dw = default_weights()
        return [{"symbol": s, "mode": "weight", "weight": w} for s, w in dw.items() if w > 0], dw

    if holdings:
        clean_holdings: list[Dict[str, object]] = []
        qty_values: Dict[str, float] = {}
        w_values: Dict[str, float] = {}
        has_qty = any(h.mode == "quantity" and (h.quantity or 0) > 0 for h in holdings)
        prices_inr = get_latest_prices_inr() if has_qty else {}

        for h in holdings:
            if h.symbol not in allowed:
                raise HTTPException(status_code=400, detail=f"Unknown asset symbol: {h.symbol}")
            if h.mode == "quantity":
                qty = float(h.quantity or 0.0)
                if qty <= 0:
                    continue
                px = float(prices_inr.get(h.symbol, 0.0))
                if px <= 0:
                    raise HTTPException(status_code=503, detail=f"Real market price unavailable for {h.symbol} to value quantity holding.")
                qty_values[h.symbol] = qty_values.get(h.symbol, 0.0) + qty * px
                clean_holdings.append({
                    "symbol": h.symbol,
                    "mode": "quantity",
                    "quantity": round(qty, 6),
                    **({"avg_buy_price": round(float(h.avg_buy_price), 4)} if h.avg_buy_price else {}),
                })
            else:
                wt = float(h.weight or 0.0)
                if wt <= 0:
                    continue
                w_values[h.symbol] = w_values.get(h.symbol, 0.0) + wt
                clean_holdings.append({"symbol": h.symbol, "mode": "weight", "weight": round(wt, 6)})

        combined = qty_values if has_qty and qty_values else w_values
        if not combined:
            raise HTTPException(status_code=400, detail="Add at least one holding with a positive quantity or weight.")
        tot_val = sum(combined.values())
        if tot_val <= 0:
            raise HTTPException(status_code=400, detail="Holdings must sum to a positive value.")
        scaled = {k: v / tot_val for k, v in combined.items()}
        return clean_holdings, _validate_and_normalize_weights(scaled)

    if raw_weights:
        norm = _validate_and_normalize_weights(raw_weights)
        clean_holdings = [{"symbol": s, "mode": "weight", "weight": w} for s, w in norm.items() if w > 0]
        return clean_holdings, norm

    raise HTTPException(status_code=400, detail="Provide at least one asset holding or allocation weight.")


# --- Public Health & Quantitative Research Endpoints ---

@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": "chronos-api",
        "version": "1.6.0",
        "oauth_configured": is_google_oauth_configured(),
        "email_delivery_configured": is_email_delivery_configured(),
    }


@app.get("/api/market/status", response_model=MarketStatusResponse)
def market_status():
    return get_market_status()


@app.get("/api/market/cues", response_model=GlobalCuesResponse)
def market_cues():
    allow_network = os.environ.get("CHRONOS_ALLOW_NETWORK_FETCH", "1").strip() != "0"
    try:
        return load_or_refresh_global_cues(force_refresh=False, allow_network=allow_network)
    except MarketDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=f"Global cues unavailable: {exc}") from exc


@app.post("/api/market/refresh", response_model=MarketStatusResponse)
def market_refresh(request: Request, auth_data: dict = Depends(require_authenticated_session)):
    require_csrf(request, auth_data)
    _enforce_rate_limit(request, "market_refresh", limit=4, window_seconds=300)
    try:
        reset_market_data_cache(force_refresh=True)
    except MarketDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=f"Market data refresh failed: {exc}") from exc
    return get_market_status()


@app.get("/api/data/summary", response_model=DatasetSummary)
def data_summary():
    try:
        return build_dataset_summary()
    except MarketDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=f"Data Unavailable: {exc}") from exc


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


# --- Authentication Status ---

@app.get("/api/auth/status", response_model=AuthStatusResponse)
def auth_status(request: Request):
    configured = is_google_oauth_configured()
    email_cfg = is_email_delivery_configured()
    auth_data = get_optional_session(request)
    if not auth_data:
        return AuthStatusResponse(
            configured=configured,
            email_delivery_configured=email_cfg,
            authenticated=False,
            user=None,
            csrf_token=None,
        )
    return AuthStatusResponse(
        configured=configured,
        email_delivery_configured=email_cfg,
        authenticated=True,
        user=auth_data["user"],
        csrf_token=auth_data["session"]["csrf_token"],
    )


# --- Email & Password Authentication ---

@app.post("/api/auth/register", status_code=201)
def auth_register(req: RegisterRequest, request: Request, response: Response):
    _enforce_rate_limit(request, "register", limit=10, window_seconds=300)
    if not req.accept_terms:
        raise HTTPException(status_code=400, detail="Please accept the Terms of Use and Privacy Policy.")
    email = req.email.strip()
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if req.password != req.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match.")
    strength_err = validate_password_strength(req.password)
    if strength_err:
        raise HTTPException(status_code=400, detail=strength_err)
    if find_user_by_email(email):
        raise HTTPException(status_code=409, detail="An account with this email already exists. Please sign in.")

    pw_hash = hash_password(req.password)
    user = create_email_user(name=req.name, email=email, password_hash=pw_hash)
    token = create_auth_token(user["id"], purpose="email_verify", ttl_minutes=24 * 60)
    frontend = get_oauth_config()["frontend_url"]
    verify_url = f"{frontend}/?verify_token={quote(token)}"
    email_sent = send_transactional_email(
        to_email=user["email"],
        subject="Verify your CHRONOS account",
        html_body=f"<p>Welcome to CHRONOS.</p><p>Verify your email by opening: <a href='{verify_url}'>{verify_url}</a></p>",
    )

    session = create_session(user["id"])
    set_session_cookie(response, session["id"])
    return {
        "user": user,
        "csrf_token": session["csrf_token"],
        "email_sent": email_sent,
        "email_delivery_configured": is_email_delivery_configured(),
        "verification_required": True,
    }


@app.post("/api/auth/login")
def auth_login(req: LoginRequest, request: Request, response: Response):
    _enforce_rate_limit(request, "login", limit=12, window_seconds=300)
    user_raw = find_user_by_email(req.email)
    if not user_raw or not user_raw.get("password_hash"):
        verify_password(req.password, DUMMY_PASSWORD_HASH)
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not verify_password(req.password, user_raw["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    session = create_session(user_raw["id"])
    set_session_cookie(response, session["id"])
    user = find_user_by_id(user_raw["id"])
    return {"user": user, "csrf_token": session["csrf_token"]}


@app.post("/api/auth/verify-email")
def auth_verify_email(req: VerifyEmailRequest, request: Request):
    _enforce_rate_limit(request, "verify_email", limit=20, window_seconds=300)
    user_id = consume_auth_token(req.token, purpose="email_verify")
    if not user_id:
        raise HTTPException(status_code=400, detail="Verification link is invalid or expired.")
    mark_email_verified(user_id)
    return {"ok": True, "verified": True}


@app.post("/api/auth/resend-verification")
def auth_resend_verification(request: Request, auth_data: dict = Depends(require_authenticated_session)):
    require_csrf(request, auth_data)
    _enforce_rate_limit(request, "resend_verify", limit=5, window_seconds=300)
    user = auth_data["user"]
    if user["email_verified"]:
        return {"ok": True, "already_verified": True, "email_sent": False, "email_delivery_configured": is_email_delivery_configured()}
    token = create_auth_token(user["id"], purpose="email_verify", ttl_minutes=24 * 60)
    frontend = get_oauth_config()["frontend_url"]
    verify_url = f"{frontend}/?verify_token={quote(token)}"
    sent = send_transactional_email(
        to_email=user["email"],
        subject="Verify your CHRONOS account",
        html_body=f"<p>Verify your email by opening: <a href='{verify_url}'>{verify_url}</a></p>",
    )
    return {"ok": True, "email_sent": sent, "email_delivery_configured": is_email_delivery_configured()}


@app.post("/api/auth/forgot-password")
def auth_forgot_password(req: ForgotPasswordRequest, request: Request):
    _enforce_rate_limit(request, "forgot_password", limit=8, window_seconds=300)
    user_raw = find_user_by_email(req.email)
    email_cfg = is_email_delivery_configured()
    email_sent = False
    if user_raw:
        token = create_auth_token(user_raw["id"], purpose="password_reset", ttl_minutes=30)
        frontend = get_oauth_config()["frontend_url"]
        reset_url = f"{frontend}/?reset_token={quote(token)}"
        email_sent = send_transactional_email(
            to_email=user_raw["email"],
            subject="Reset your CHRONOS password",
            html_body=f"<p>Reset your CHRONOS password (valid 30 minutes): <a href='{reset_url}'>{reset_url}</a></p>",
        )
    # Generic non-enumerating response; honest about email delivery config
    return {
        "ok": True,
        "message": "If an account exists for that email, recovery instructions have been prepared.",
        "email_delivery_configured": email_cfg,
        "email_sent": email_sent,
    }


@app.post("/api/auth/reset-password")
def auth_reset_password(req: ResetPasswordRequest, request: Request, response: Response):
    _enforce_rate_limit(request, "reset_password", limit=10, window_seconds=300)
    if req.password != req.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match.")
    strength_err = validate_password_strength(req.password)
    if strength_err:
        raise HTTPException(status_code=400, detail=strength_err)
    user_id = consume_auth_token(req.token, purpose="password_reset")
    if not user_id:
        raise HTTPException(status_code=400, detail="Password reset link is invalid or expired.")
    set_user_password(user_id, hash_password(req.password))
    delete_all_user_sessions(user_id)
    clear_session_cookie(response)
    return {"ok": True, "message": "Password updated. Please sign in with your new password."}


# --- Google OAuth 2.0 / OIDC (PKCE S256) with Verified Account Linking ---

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

    google_sub = claims["sub"]
    email = claims.get("email", "")
    name = claims.get("name", "")
    picture = claims.get("picture", "")

    # 1. Existing Google identity -> sign in directly
    linked_user = find_user_by_google_sub(google_sub)
    if linked_user:
        user = upsert_google_user(google_sub=google_sub, email=email, name=name, picture=picture)
        session = create_session(user["id"])
        resp = RedirectResponse(url=f"{frontend}/?auth=success", status_code=302)
        set_session_cookie(resp, session["id"])
        return resp

    # 2. Email already registered via password -> DO NOT auto-merge! Require verified linking.
    existing_email_user = find_user_by_email(email)
    if existing_email_user:
        link_token = create_pending_google_link(google_sub=google_sub, email=email, name=name, picture=picture)
        return RedirectResponse(
            url=f"{frontend}/?link_token={quote(link_token)}&link_email={quote(email)}",
            status_code=302,
        )

    # 3. Brand new Google user
    user = upsert_google_user(google_sub=google_sub, email=email, name=name, picture=picture)
    session = create_session(user["id"])
    resp = RedirectResponse(url=f"{frontend}/?auth=success", status_code=302)
    set_session_cookie(resp, session["id"])
    return resp


@app.post("/api/auth/link-google")
def auth_link_google(req: LinkGoogleRequest, request: Request, response: Response):
    _enforce_rate_limit(request, "link_google", limit=10, window_seconds=300)
    pending = consume_pending_google_link(req.link_token, delete=False)
    if not pending:
        raise HTTPException(status_code=400, detail="Account linking session expired. Please retry Google sign-in.")
    user_raw = find_user_by_email(pending["email"])
    if not user_raw or not verify_password(req.password, user_raw.get("password_hash")):
        raise HTTPException(status_code=401, detail="Invalid password for existing account.")
    consume_pending_google_link(req.link_token, delete=True)
    user = link_google_identity(user_raw["id"], pending["google_sub"], pending.get("picture", ""))
    session = create_session(user["id"])
    set_session_cookie(response, session["id"])
    return {"user": user, "csrf_token": session["csrf_token"], "linked": True}


@app.post("/api/auth/logout")
def auth_logout(request: Request, response: Response, auth_data: dict = Depends(require_authenticated_session)):
    require_csrf(request, auth_data)
    logout_session(request, response)
    return {"ok": True}


# --- Account Management & Security ---

@app.get("/api/runs")
def recent_runs(auth_data: dict = Depends(require_authenticated_session)):
    return {"runs": list_runs(15)}


@app.patch("/api/account/profile")
def account_update_profile(
    req: UpdateProfileRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    updated = update_user_profile(auth_data["user"]["id"], req.name)
    if not updated:
        raise HTTPException(status_code=404, detail="Account not found.")
    return {"user": updated}


@app.post("/api/account/password")
def account_change_password(
    req: ChangePasswordRequest,
    request: Request,
    response: Response,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    if req.new_password != req.confirm_password:
        raise HTTPException(status_code=400, detail="New passwords do not match.")
    strength_err = validate_password_strength(req.new_password)
    if strength_err:
        raise HTTPException(status_code=400, detail=strength_err)

    user_raw = find_user_raw_by_id(auth_data["user"]["id"])
    if not user_raw:
        raise HTTPException(status_code=404, detail="Account not found.")

    if user_raw.get("password_hash"):
        if not req.current_password or not verify_password(req.current_password, user_raw["password_hash"]):
            raise HTTPException(status_code=401, detail="Current password is incorrect.")

    set_user_password(user_raw["id"], hash_password(req.new_password))
    # Rotate session & invalidate all other active sessions
    delete_all_user_sessions(user_raw["id"])
    new_session = create_session(user_raw["id"])
    set_session_cookie(response, new_session["id"])
    return {"ok": True, "csrf_token": new_session["csrf_token"], "user": find_user_by_id(user_raw["id"])}


@app.get("/api/account/export")
def account_export(auth_data: dict = Depends(require_authenticated_session)):
    exported = export_user_data(auth_data["user"]["id"])
    if not exported:
        raise HTTPException(status_code=404, detail="Account not found.")
    return JSONResponse(content=exported)


@app.delete("/api/account")
def account_delete(
    request: Request,
    response: Response,
    req: Optional[DeleteAccountRequest] = None,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    user_raw = find_user_raw_by_id(auth_data["user"]["id"])
    if not user_raw:
        raise HTTPException(status_code=404, detail="Account not found.")
    if user_raw.get("password_hash"):
        if not req or not req.current_password or not verify_password(req.current_password, user_raw["password_hash"]):
            raise HTTPException(status_code=401, detail="Current password is required to delete your account.")
    else:
        if req and req.confirm_text is not None and req.confirm_text != "DELETE":
            raise HTTPException(status_code=400, detail="Please type DELETE to confirm account deletion.")
    deleted = delete_user_account(auth_data["user"]["id"])
    clear_session_cookie(response)
    if not deleted:
        raise HTTPException(status_code=404, detail="Account not found.")
    return {"ok": True, "deleted": True}


# --- Private Multi-User Workspace ---

@app.get("/api/workspace", response_model=WorkspaceResponse)
def workspace_get(auth_data: dict = Depends(require_authenticated_session)):
    return get_workspace(auth_data["user"]["id"])


@app.patch("/api/workspace/onboarding")
def workspace_update_onboarding(
    req: OnboardingUpdateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    user = update_onboarding_status(auth_data["user"]["id"], completed=req.completed, skipped=req.skipped)
    return {"ok": True, "user": user}


@app.post("/api/workspace/portfolios", response_model=SavedPortfolio, status_code=201)
def workspace_create_portfolio(
    req: PortfolioCreateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    try:
        holdings, weights = _resolve_holdings_and_weights(req.holdings, req.weights, clone_sample=req.clone_sample)
    except MarketDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    source = "sample_import" if req.clone_sample else req.source
    try:
        return create_portfolio(
            user_id=auth_data["user"]["id"],
            name=req.name,
            description=req.description,
            base_currency=req.base_currency,
            weights=weights,
            holdings=holdings,
            source=source,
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
    norm_weights = None
    clean_holdings = None
    try:
        if req.holdings is not None:
            clean_holdings, norm_weights = _resolve_holdings_and_weights(req.holdings, None, clone_sample=False)
        elif req.weights is not None:
            clean_holdings, norm_weights = _resolve_holdings_and_weights(None, req.weights, clone_sample=False)
    except MarketDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    updated = update_portfolio(
        user_id=auth_data["user"]["id"],
        portfolio_id=portfolio_id,
        name=req.name,
        description=req.description,
        base_currency=req.base_currency,
        weights=norm_weights,
        holdings=clean_holdings,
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


@app.post("/api/workspace/optimizations", response_model=OptimizationHistoryItem, status_code=201)
def workspace_save_optimization(
    req: OptimizationHistoryCreateRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    return create_optimization_history(
        user_id=auth_data["user"]["id"],
        portfolio_name=req.portfolio_name,
        constraints=req.constraints,
        summary=req.summary,
    )


@app.post("/api/workspace/watchlist", response_model=WatchlistItem, status_code=201)
def workspace_add_watchlist(
    req: WatchlistAddRequest,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    sym = req.symbol.strip().upper()
    if sym not in set(ALL_SYMBOLS):
        raise HTTPException(status_code=400, detail=f"Unknown asset symbol: {sym}")
    return add_watchlist_item(auth_data["user"]["id"], sym)


@app.delete("/api/workspace/watchlist/{symbol}")
def workspace_remove_watchlist(
    symbol: str,
    request: Request,
    auth_data: dict = Depends(require_authenticated_session),
):
    require_csrf(request, auth_data)
    remove_watchlist_item(auth_data["user"]["id"], symbol)
    return {"ok": True}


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
