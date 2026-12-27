export interface AssetMeta {
  symbol: string
  name: string
  sector: string
  asset_class: 'equity' | 'bank' | 'index' | 'commodity' | 'fx' | 'bond'
  currency: string
  default_weight: number
  annual_mu_assumption: number
  annual_vol_assumption: number
  description: string
  exchange_symbol?: string
  corporate_action_note?: string
}

export interface DatasetSummary {
  provenance: string
  is_synthetic: boolean
  data_status?: string
  provider?: string
  fetched_at?: string | null
  latest_observation_date?: string | null
  is_stale?: boolean
  coverage_note?: string
  warnings?: string[]
  notice: string
  start_date: string
  end_date: string
  trading_days: number
  assets: AssetMeta[]
  dates: string[]
  prices: Record<string, number[]>
  latest_prices: Record<string, number>
  annual_return: Record<string, number>
  annual_vol: Record<string, number>
  max_drawdown: Record<string, number>
  correlation: number[][]
  covariance_annual: number[][]
  symbols: string[]
}

export interface FactorShock {
  oil_pct: number
  inrusd_pct: number
  rate_bps: number
  banking_stress: number
  tech_crash: number
  global_recession: number
}

export interface ScenarioCatalogItem {
  id: string
  name: string
  description: string
  shocks: FactorShock
}

export interface ScenarioAssetImpact {
  symbol: string
  name: string
  sector: string
  first_order_pct: number
  cascading_pct: number
  total_pct: number
  portfolio_loss_contrib_pct: number
  stress_score: number
}

export interface ContagionFrame {
  step: number
  label: string
  asset_impacts_pct: Record<string, number>
  cumulative_portfolio_pct: number
}

export interface NetworkEdge {
  source: string
  target: string
  weight: number
  kind: 'economic' | 'statistical'
}

export interface ScenarioResponse {
  scenario_id: string
  name: string
  description: string
  is_hypothetical: boolean
  disclaimer: string
  shocks: FactorShock
  portfolio_first_order_pct: number
  portfolio_cascading_pct: number
  portfolio_total_pct: number
  sector_vulnerability: Record<string, number>
  asset_impacts: ScenarioAssetImpact[]
  contagion_timeline: ContagionFrame[]
  network_edges: NetworkEdge[]
}

export interface SimulationResponse {
  model: string
  n_paths: number
  horizon_days: number
  seed: number
  use_ledoit_wolf: boolean
  expected_return_annual: number
  volatility_annual: number
  sharpe_ratio: number
  var_95: number
  var_99: number
  cvar_95: number
  cvar_99: number
  max_drawdown_median: number
  max_drawdown_p95: number
  prob_loss: number
  terminal_return_mean: number
  terminal_return_std: number
  percentile_days: number[]
  percentile_bands: Record<string, number[]>
  histogram_bins: number[]
  histogram_counts: number[]
  risk_contributions: Record<string, number>
  garch_params?: Record<string, Record<string, number>>
  garch_fallback_used: boolean
  warnings: string[]
}

export interface PortfolioProfile {
  id: string
  name: string
  weights: Record<string, number>
  expected_return_annual: number
  volatility_annual: number
  sharpe_ratio: number
  var_95_annual: number
  cvar_95_annual: number
  max_drawdown_est: number
  turnover: number
  tx_cost_pct: number
  feasible: boolean
  note: string
}

export interface OptimizationResponse {
  symbols: string[]
  portfolios: PortfolioProfile[]
  efficient_frontier: { volatility: number; expected_return: number; sharpe: number }[]
  constraints: Record<string, unknown>
  scenario_comparison: Record<string, string | number>[]
  warnings: string[]
}

export interface BacktestSeries {
  strategy: string
  cumulative_returns: number[]
  drawdowns: number[]
  annual_return: number
  annual_vol: number
  sharpe_ratio: number
  max_drawdown: number
  total_turnover: number
  total_tx_cost_pct: number
  var95_exceptions: number
  var95_exception_rate: number
}

export interface BacktestResponse {
  test_dates: string[]
  train_days: number
  rebalance_days: number
  transaction_cost_bps: number
  no_lookahead_verified: boolean
  strategies: BacktestSeries[]
  honest_assessment: string
}

export interface AnalystParseResponse {
  prompt: string
  mode: string
  parsed_shocks: FactorShock
  confidence_note: string
  extracted_clauses: string[]
  requires_review: boolean
  explanation_preview: string
}

export interface AnalystExplainResponse {
  mode: string
  summary: string
  top_risk_drivers: string[]
  assumptions: string[]
  limitations: string[]
  suggested_actions: string[]
}

export interface UserProfile {
  id: string
  email: string
  name: string
  picture: string
  email_verified: boolean
  onboarding_completed: boolean
  onboarding_skipped: boolean
  has_password: boolean
  auth_methods: string[]
  created_at: string
}

export interface AuthStatusResponse {
  configured: boolean
  email_delivery_configured: boolean
  provider: 'google'
  authenticated: boolean
  user: UserProfile | null
  csrf_token: string | null
}

export interface UserPreferences {
  default_model: 'gbm' | 'student_t' | 'garch'
  default_horizon: number
  last_module: string
  updated_at?: string
}

export interface HoldingInput {
  symbol: string
  mode: 'weight' | 'quantity'
  weight?: number
  quantity?: number
  avg_buy_price?: number
}

export interface WatchlistItem {
  symbol: string
  created_at: string
}

export interface MarketStatusResponse {
  data_status: string
  is_synthetic: boolean
  is_stale: boolean
  provider: string
  fetched_at?: string | null
  start_date?: string | null
  end_date?: string | null
  latest_observation_date?: string | null
  trading_days: number
  coverage_note: string
  warnings: string[]
  optional_providers: Record<string, boolean>
}

export interface SavedPortfolio {
  id: string
  name: string
  description: string
  base_currency?: 'INR' | 'USD'
  weights: Record<string, number>
  holdings?: HoldingInput[]
  source?: 'user' | 'sample_import'
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface SavedScenario {
  id: string
  name: string
  scenario_id: string
  shocks: FactorShock
  last_result?: Record<string, unknown> | null
  created_at: string
}

export interface SimulationHistoryItem {
  id: string
  model: string
  n_paths: number
  horizon_days: number
  seed: number
  portfolio_name: string
  summary: Record<string, unknown>
  created_at: string
}

export interface OptimizationHistoryItem {
  id: string
  portfolio_name: string
  constraints: Record<string, unknown>
  summary: Record<string, unknown>
  created_at: string
}

export interface WorkspaceResponse {
  portfolios: SavedPortfolio[]
  saved_scenarios: SavedScenario[]
  simulation_history: SimulationHistoryItem[]
  optimization_history: OptimizationHistoryItem[]
  watchlists: WatchlistItem[]
  preferences: UserPreferences
}

export interface GlobalCueItem {
  id: string
  symbol: string
  label: string
  group: string
  currency: string
  price: number
  prev_close: number
  change_pct: number
  market_time_iso?: string | null
}

export interface GlobalCuesResponse {
  provider: string
  data_status: string
  fetched_at?: string | null
  is_stale: boolean
  is_synthetic: boolean
  cues: GlobalCueItem[]
  warnings: string[]
}

export interface RegimeAnalysis {
  regime: 'Calm' | 'Normal' | 'Elevated' | 'High Stress'
  vol20Annual: number
  vol252Annual: number
  volRatio: number
  corr20: number
  corr252: number
  corrShift: number
  heldCount: number
  effectiveBets252: number
  effectiveBets20: number
  betas: { nifty: number; brent: number; usdinr: number; gold: number }
  r2: number
}

export interface PreMarketBrief {
  overnightShock: FactorShock
  expectedOpenBiasPct: number
  openRangeLowPct: number
  openRangeHighPct: number
  expectedOpenBiasMoney: number | null
  openRangeLowMoney: number | null
  openRangeHighMoney: number | null
  vixScale: number
  topDrags: { symbol: string; contribPct: number; impactPct: number }[]
  topOffsets: { symbol: string; contribPct: number; impactPct: number }[]
  summary: string
}

export interface PreTradeSnapshot {
  annualVol: number
  var95DailyPct: number
  var95DailyMoney: number | null
  maxDrawdown: number
  worstCrisisPct: number
  worstCrisisName: string
  effectiveBets: number
}

export interface PreTradeResult {
  symbol: string
  deltaWeight: number
  before: PreTradeSnapshot
  after: PreTradeSnapshot
  afterWeights: Record<string, number>
  verdict: 'Diversifier' | 'Risk-Reducing Trim' | 'Neutral Shift' | 'Concentration Risk'
  explanation: string
}

export type HedgeAsset = 'GOLD' | 'ITC' | 'USDINR' | 'CASH'

export interface HedgeSolution {
  hedgeAsset: HedgeAsset
  targetMaxLossPct: number
  feasible: boolean
  requiredShiftPct: number
  requiredShiftMoney: number | null
  beforeWorstPct: number
  afterWorstPct: number
  worstScenarioName: string
  beforeVol: number
  afterVol: number
  afterWeights: Record<string, number>
  note: string
}
