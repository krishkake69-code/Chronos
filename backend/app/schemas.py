from __future__ import annotations
from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class AssetMeta(BaseModel):
    symbol: str
    name: str
    sector: str
    asset_class: Literal["equity", "bank", "index", "commodity", "fx", "bond"]
    currency: str = "INR"
    default_weight: float = 0.0
    annual_mu_assumption: float
    annual_vol_assumption: float
    description: str
    exchange_symbol: str = ""
    corporate_action_note: str = ""


class DatasetSummary(BaseModel):
    provenance: str
    is_synthetic: bool
    data_status: str = "Historical Market Data"
    provider: str = "Offline Sample"
    fetched_at: Optional[str] = None
    latest_observation_date: Optional[str] = None
    is_stale: bool = False
    coverage_note: str = ""
    warnings: List[str] = Field(default_factory=list)
    notice: str
    start_date: str
    end_date: str
    trading_days: int
    assets: List[AssetMeta]
    dates: List[str]
    prices: Dict[str, List[float]]
    latest_prices: Dict[str, float]
    annual_return: Dict[str, float]
    annual_vol: Dict[str, float]
    max_drawdown: Dict[str, float]
    correlation: List[List[float]]
    covariance_annual: List[List[float]]
    symbols: List[str]


class MarketStatusResponse(BaseModel):
    data_status: str
    is_synthetic: bool
    is_stale: bool
    provider: str
    fetched_at: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    latest_observation_date: Optional[str] = None
    trading_days: int = 0
    coverage_note: str = ""
    warnings: List[str] = Field(default_factory=list)
    optional_providers: Dict[str, bool] = Field(default_factory=dict)


class GlobalCueItem(BaseModel):
    id: str
    symbol: str
    label: str
    group: str
    currency: str
    price: float
    prev_close: float
    change_pct: float
    market_time_iso: Optional[str] = None


class GlobalCuesResponse(BaseModel):
    provider: str
    data_status: str
    fetched_at: Optional[str] = None
    is_stale: bool = False
    is_synthetic: bool = False
    cues: List[GlobalCueItem]
    warnings: List[str] = Field(default_factory=list)


class HoldingInput(BaseModel):
    symbol: str
    mode: Literal["weight", "quantity"] = "weight"
    weight: Optional[float] = Field(default=None, ge=0.0, le=1000.0)
    quantity: Optional[float] = Field(default=None, ge=0.0, le=1e9)
    avg_buy_price: Optional[float] = Field(default=None, gt=0.0, le=1e9)


class WatchlistItem(BaseModel):
    symbol: str
    created_at: str


class WatchlistAddRequest(BaseModel):
    symbol: str = Field(min_length=1, max_length=24)


class SimulationRequest(BaseModel):
    weights: Dict[str, float]
    n_paths: int = Field(default=10000, ge=500, le=25000)
    horizon_days: int = Field(default=252, ge=10, le=756)
    model: Literal["gbm", "student_t", "garch"] = "student_t"
    df_t: float = Field(default=5.0, ge=3.0, le=30.0)
    seed: int = 42
    use_ledoit_wolf: bool = True
    risk_free_rate: float = Field(default=0.065, ge=0.0, le=0.25)


class SimulationResponse(BaseModel):
    model: str
    n_paths: int
    horizon_days: int
    seed: int
    use_ledoit_wolf: bool
    expected_return_annual: float
    volatility_annual: float
    sharpe_ratio: float
    var_95: float
    var_99: float
    cvar_95: float
    cvar_99: float
    max_drawdown_median: float
    max_drawdown_p95: float
    prob_loss: float
    terminal_return_mean: float
    terminal_return_std: float
    percentile_days: List[int]
    percentile_bands: Dict[str, List[float]]
    histogram_bins: List[float]
    histogram_counts: List[int]
    risk_contributions: Dict[str, float]
    garch_params: Optional[Dict[str, Dict[str, float]]] = None
    garch_fallback_used: bool = False
    warnings: List[str] = Field(default_factory=list)


class FactorShock(BaseModel):
    oil_pct: float = Field(default=0.0, ge=-80.0, le=200.0)
    inrusd_pct: float = Field(default=0.0, ge=-30.0, le=50.0, description="Positive means INR depreciates vs USD")
    rate_bps: float = Field(default=0.0, ge=-400.0, le=600.0)
    banking_stress: float = Field(default=0.0, ge=0.0, le=1.0)
    tech_crash: float = Field(default=0.0, ge=0.0, le=1.0)
    global_recession: float = Field(default=0.0, ge=0.0, le=1.0)


class ScenarioRequest(BaseModel):
    scenario_id: Optional[str] = None
    custom_shocks: Optional[FactorShock] = None
    weights: Optional[Dict[str, float]] = None
    propagation_steps: int = Field(default=4, ge=1, le=8)
    damping: float = Field(default=0.45, ge=0.05, le=0.8)


class ScenarioAssetImpact(BaseModel):
    symbol: str
    name: str
    sector: str
    first_order_pct: float
    cascading_pct: float
    total_pct: float
    portfolio_loss_contrib_pct: float
    stress_score: float


class ContagionFrame(BaseModel):
    step: int
    label: str
    asset_impacts_pct: Dict[str, float]
    cumulative_portfolio_pct: float


class ScenarioResponse(BaseModel):
    scenario_id: str
    name: str
    description: str
    is_hypothetical: bool = True
    disclaimer: str
    shocks: FactorShock
    portfolio_first_order_pct: float
    portfolio_cascading_pct: float
    portfolio_total_pct: float
    sector_vulnerability: Dict[str, float]
    asset_impacts: List[ScenarioAssetImpact]
    contagion_timeline: List[ContagionFrame]
    network_edges: List[Dict[str, object]]


class OptimizationRequest(BaseModel):
    min_weight: float = Field(default=0.0, ge=0.0, le=0.5)
    max_weight: float = Field(default=0.35, ge=0.05, le=1.0)
    risk_free_rate: float = Field(default=0.065, ge=0.0, le=0.25)
    transaction_cost_bps: float = Field(default=10.0, ge=0.0, le=100.0)
    current_weights: Optional[Dict[str, float]] = None
    target_symbols: Optional[List[str]] = None
    seed: int = 42


class PortfolioProfile(BaseModel):
    id: str
    name: str
    weights: Dict[str, float]
    expected_return_annual: float
    volatility_annual: float
    sharpe_ratio: float
    var_95_annual: float
    cvar_95_annual: float
    max_drawdown_est: float
    turnover: float
    tx_cost_pct: float
    feasible: bool = True
    note: str = ""


class OptimizationResponse(BaseModel):
    symbols: List[str]
    portfolios: List[PortfolioProfile]
    efficient_frontier: List[Dict[str, float]]
    constraints: Dict[str, object]
    scenario_comparison: List[Dict[str, object]]
    warnings: List[str] = Field(default_factory=list)


class BacktestRequest(BaseModel):
    train_days: int = Field(default=252, ge=120, le=600)
    rebalance_days: int = Field(default=21, ge=5, le=126)
    transaction_cost_bps: float = Field(default=10.0, ge=0.0, le=100.0)
    risk_free_rate: float = Field(default=0.065, ge=0.0, le=0.25)


class BacktestSeries(BaseModel):
    strategy: str
    cumulative_returns: List[float]
    drawdowns: List[float]
    annual_return: float
    annual_vol: float
    sharpe_ratio: float
    max_drawdown: float
    total_turnover: float
    total_tx_cost_pct: float
    var95_exceptions: int
    var95_exception_rate: float


class BacktestResponse(BaseModel):
    test_dates: List[str]
    train_days: int
    rebalance_days: int
    transaction_cost_bps: float
    no_lookahead_verified: bool
    strategies: List[BacktestSeries]
    honest_assessment: str


class AnalystParseRequest(BaseModel):
    prompt: str = Field(min_length=3, max_length=1000)
    weights: Optional[Dict[str, float]] = None


class AnalystParseResponse(BaseModel):
    prompt: str
    mode: Literal["deterministic", "gemini"]
    parsed_shocks: FactorShock
    confidence_note: str
    extracted_clauses: List[str]
    requires_review: bool = True
    explanation_preview: str


class AnalystExplainRequest(BaseModel):
    scenario: ScenarioResponse
    simulation: Optional[SimulationResponse] = None


class AnalystExplainResponse(BaseModel):
    mode: Literal["deterministic", "gemini"]
    summary: str
    top_risk_drivers: List[str]
    assumptions: List[str]
    limitations: List[str]
    suggested_actions: List[str]


# --- Multi-User Auth & Personal Workspace Schemas (Q15 + Q16 + Q17) ---

class UserProfile(BaseModel):
    id: str
    email: str
    name: str
    picture: str = ""
    email_verified: bool = False
    onboarding_completed: bool = False
    onboarding_skipped: bool = False
    has_password: bool = False
    auth_methods: List[str] = Field(default_factory=list)
    created_at: str


class AuthStatusResponse(BaseModel):
    configured: bool
    email_delivery_configured: bool = False
    provider: Literal["google"] = "google"
    authenticated: bool
    user: Optional[UserProfile] = None
    csrf_token: Optional[str] = None


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)
    confirm_password: str = Field(min_length=1, max_length=128)
    accept_terms: bool = False


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10, max_length=256)
    password: str = Field(min_length=1, max_length=128)
    confirm_password: str = Field(min_length=1, max_length=128)


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=10, max_length=256)


class LinkGoogleRequest(BaseModel):
    link_token: str = Field(min_length=10, max_length=256)
    password: str = Field(min_length=1, max_length=128)


class UpdateProfileRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class ChangePasswordRequest(BaseModel):
    current_password: Optional[str] = Field(default=None, max_length=128)
    new_password: str = Field(min_length=1, max_length=128)
    confirm_password: str = Field(min_length=1, max_length=128)


class DeleteAccountRequest(BaseModel):
    current_password: Optional[str] = Field(default=None, max_length=128)
    confirm_text: Optional[str] = Field(default=None, max_length=32)


class OnboardingUpdateRequest(BaseModel):
    completed: Optional[bool] = None
    skipped: Optional[bool] = None


class UserPreferences(BaseModel):
    default_model: Literal["gbm", "student_t", "garch"] = "student_t"
    default_horizon: int = Field(default=252, ge=10, le=756)
    last_module: str = "overview"
    updated_at: Optional[str] = None


class UserPreferencesUpdate(BaseModel):
    default_model: Optional[Literal["gbm", "student_t", "garch"]] = None
    default_horizon: Optional[int] = Field(default=None, ge=10, le=756)
    last_module: Optional[str] = Field(default=None, max_length=40)


class PortfolioCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=240)
    base_currency: Literal["INR", "USD"] = "INR"
    weights: Optional[Dict[str, float]] = None
    holdings: Optional[List[HoldingInput]] = None
    source: Literal["user", "sample_import"] = "user"
    clone_sample: bool = False
    set_active: bool = True


class PortfolioUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    description: Optional[str] = Field(default=None, max_length=240)
    base_currency: Optional[Literal["INR", "USD"]] = None
    weights: Optional[Dict[str, float]] = None
    holdings: Optional[List[HoldingInput]] = None
    is_active: Optional[bool] = None


class SavedPortfolio(BaseModel):
    id: str
    name: str
    description: str
    base_currency: str = "INR"
    weights: Dict[str, float]
    holdings: List[HoldingInput] = Field(default_factory=list)
    source: str = "user"
    is_active: bool
    created_at: str
    updated_at: str


class SavedScenarioCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    scenario_id: str = Field(default="custom", max_length=48)
    shocks: FactorShock
    last_result: Optional[Dict[str, object]] = None


class SavedScenario(BaseModel):
    id: str
    name: str
    scenario_id: str
    shocks: Dict[str, float]
    last_result: Optional[Dict[str, object]] = None
    created_at: str


class SimulationHistoryCreateRequest(BaseModel):
    model: Literal["gbm", "student_t", "garch"]
    n_paths: int = Field(ge=500, le=25000)
    horizon_days: int = Field(ge=10, le=756)
    seed: int = 42
    portfolio_name: str = Field(default="", max_length=80)
    summary: Dict[str, object]


class SimulationHistoryItem(BaseModel):
    id: str
    model: str
    n_paths: int
    horizon_days: int
    seed: int
    portfolio_name: str
    summary: Dict[str, object]
    created_at: str


class OptimizationHistoryCreateRequest(BaseModel):
    portfolio_name: str = Field(default="", max_length=80)
    constraints: Dict[str, object]
    summary: Dict[str, object]


class OptimizationHistoryItem(BaseModel):
    id: str
    portfolio_name: str
    constraints: Dict[str, object]
    summary: Dict[str, object]
    created_at: str


class WorkspaceResponse(BaseModel):
    portfolios: List[SavedPortfolio]
    saved_scenarios: List[SavedScenario]
    simulation_history: List[SimulationHistoryItem]
    optimization_history: List[OptimizationHistoryItem] = Field(default_factory=list)
    watchlists: List[WatchlistItem] = Field(default_factory=list)
    preferences: UserPreferences
