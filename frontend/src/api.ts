import {
  DEFAULT_SAMPLE_WEIGHTS,
  SCENARIO_CATALOG,
  computeScenarioLocally,
  rawMarketPayloadToSummary,
  runLocalBacktest,
  runLocalMonteCarlo,
  runLocalOptimization,
} from './quant'
import type {
  AnalystExplainResponse,
  AnalystParseResponse,
  AuthStatusResponse,
  BacktestResponse,
  DatasetSummary,
  FactorShock,
  GlobalCuesResponse,
  HoldingInput,
  MarketStatusResponse,
  OptimizationHistoryItem,
  OptimizationResponse,
  SavedPortfolio,
  SavedScenario,
  ScenarioCatalogItem,
  ScenarioResponse,
  SimulationHistoryItem,
  SimulationResponse,
  UserPreferences,
  UserProfile,
  WatchlistItem,
  WorkspaceResponse,
} from './types'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''

let csrfToken: string | null = null
export function setCsrfToken(token: string | null) {
  csrfToken = token
}

export function getGoogleLoginUrl(): string {
  return `${API_BASE}/api/auth/google/start`
}

let realMarketPromise: Promise<DatasetSummary> | null = null
let useClientQuantMode = false

// Loads genuine historical market data from (1) FastAPI backend, (2) Cloudflare Worker D1-cached Yahoo API,
// or (3) bundled verified real market JSON snapshot — NEVER silently substitutes synthetic data.
async function loadRealMarketData(): Promise<DatasetSummary> {
  if (!realMarketPromise) {
    realMarketPromise = (async () => {
      // 1. Try FastAPI backend endpoint
      try {
        const r1 = await fetch(`${API_BASE}/api/data/summary`)
        if (r1.ok && (r1.headers.get('content-type') ?? '').includes('application/json')) {
          return (await r1.json()) as DatasetSummary
        }
      } catch { /* fall through */ }
      // 2. Try Cloudflare Worker D1-cached live Yahoo endpoint
      try {
        const r2 = await fetch(`${API_BASE}/api/market/data`)
        if (r2.ok && (r2.headers.get('content-type') ?? '').includes('application/json')) {
          return (await r2.json()) as DatasetSummary
        }
      } catch { /* fall through */ }
      // 3. Try bundled verified real historical snapshot (clearly labeled Historical Market Data)
      const r3 = await fetch('/data/market_data_real.json')
      if (!r3.ok) {
        realMarketPromise = null
        throw new Error('Data Unavailable: real market history could not be loaded.')
      }
      const raw = await r3.json()
      const summary = rawMarketPayloadToSummary(raw)
      summary.data_status = 'Cached Market Data'
      summary.is_stale = true
      useClientQuantMode = true
      return summary
    })()
  }
  return realMarketPromise
}

export function invalidateMarketDataCache() {
  realMarketPromise = null
}

async function quantReq<T>(path: string, init?: RequestInit): Promise<T> {
  if (useClientQuantMode) throw new Error('CLIENT_QUANT')
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...init,
  })
  const ct = res.headers.get('content-type') ?? ''
  if (!res.ok || !ct.includes('application/json')) {
    if (!API_BASE && res.status === 404) useClientQuantMode = true
    throw new Error(`HTTP ${res.status}`)
  }
  return res.json() as Promise<T>
}

// Strict authenticated request — NEVER falls back to fake/static user data
async function privateReq<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  }
  if (csrfToken && (method === 'POST' || method === 'PATCH' || method === 'DELETE')) {
    headers['X-CSRF-Token'] = csrfToken
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    method,
    headers,
    credentials: 'include',
  })
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}))
    throw new Error(errBody.detail || `Request failed (HTTP ${res.status})`)
  }
  return res.json() as Promise<T>
}

function parseLocally(prompt: string): AnalystParseResponse {
  const t = prompt.toLowerCase()
  const clauses: string[] = []
  let oil_pct = 0, inrusd_pct = 0, rate_bps = 0, banking_stress = 0, tech_crash = 0, global_recession = 0
  const mOil = t.match(/(?:oil|crude|brent)[^0-9\-+]{0,24}(rises?|jumps?|surges?|up|falls?|drops?|down)?\s*([\-+]?\d+(?:\.\d+)?)\s*%/)
  if (mOil) {
    oil_pct = Number(mOil[2]) * ((mOil[1] ?? '').match(/^(fall|drop|down)/) ? -1 : 1)
    clauses.push(`Oil shock parsed as ${oil_pct >= 0 ? '+' : ''}${oil_pct.toFixed(1)}%`)
  }
  const mFx = t.match(/(?:inr|rupee|usdinr|currency)[^0-9\-+]{0,28}(depreciat\w*|weaken\w*|falls?|drops?|appreciat\w*|strengthen\w*)?[^0-9\-+]{0,12}([\-+]?\d+(?:\.\d+)?)\s*%/)
  if (mFx) {
    inrusd_pct = Number(mFx[2]) * ((mFx[1] ?? '').match(/^(apprec|strength)/) ? -1 : 1)
    clauses.push(`INR/USD move parsed as ${inrusd_pct >= 0 ? '+' : ''}${inrusd_pct.toFixed(1)}%`)
  }
  const mRate = t.match(/(?:rate|rates|interest|repo|rbi)[^0-9\-+]{0,28}(rises?|hikes?|increases?|cuts?|drops?|falls?)?[^0-9\-+]{0,12}([\-+]?\d+(?:\.\d+)?)\s*(bps|basis points|%)/)
  if (mRate) {
    rate_bps = Number(mRate[2]) * (mRate[3] === '%' ? 100 : 1) * ((mRate[1] ?? '').match(/^(cut|drop|fall)/) ? -1 : 1)
    clauses.push(`Interest-rate shift parsed as ${rate_bps >= 0 ? '+' : ''}${rate_bps.toFixed(0)} bps`)
  }
  if (/bank crisis|banking crisis|npa|credit crunch|bank stress/.test(t)) { banking_stress = 0.65; clauses.push('Banking stress flag set to 0.65') }
  if (/tech crash|it crash|tech bubble|ai bubble|software crash/.test(t)) { tech_crash = 0.7; clauses.push('Technology crash flag set to 0.70') }
  if (/recession|global slowdown|downturn/.test(t)) { global_recession = 0.65; clauses.push('Global recession flag set to 0.65') }
  if (!clauses.length) clauses.push('No explicit numeric shocks matched; review and adjust sliders before running.')
  return {
    prompt,
    mode: 'deterministic',
    parsed_shocks: { oil_pct, inrusd_pct, rate_bps, banking_stress, tech_crash, global_recession },
    confidence_note: 'Parsed deterministically. Human review required before execution.',
    extracted_clauses: clauses,
    requires_review: true,
    explanation_preview: `Ready to simulate Oil ${oil_pct >= 0 ? '+' : ''}${oil_pct}%, INR ${inrusd_pct >= 0 ? '+' : ''}${inrusd_pct}%, Rates ${rate_bps >= 0 ? '+' : ''}${rate_bps} bps.`,
  }
}

export const api = {
  // --- Real Market Data & Status ---
  dataSummary: () => loadRealMarketData(),
  globalCues: async (): Promise<GlobalCuesResponse | null> => {
    try {
      const r1 = await fetch(`${API_BASE}/api/market/cues`)
      if (r1.ok && (r1.headers.get('content-type') ?? '').includes('application/json')) {
        return (await r1.json()) as GlobalCuesResponse
      }
    } catch { /* fall through */ }
    try {
      const r2 = await fetch('/data/global_cues_real.json')
      if (r2.ok) {
        const raw = (await r2.json()) as GlobalCuesResponse
        return { ...raw, is_stale: true, data_status: 'Cached Market Data' }
      }
    } catch { /* fall through */ }
    return null
  },
  marketStatus: async (): Promise<MarketStatusResponse> => {
    try {
      const r = await fetch(`${API_BASE}/api/market/status`)
      if (r.ok && (r.headers.get('content-type') ?? '').includes('application/json')) return (await r.json()) as MarketStatusResponse
    } catch { /* fall through */ }
    const d = await loadRealMarketData()
    return {
      data_status: d.data_status || 'Historical Market Data',
      is_synthetic: d.is_synthetic,
      is_stale: Boolean(d.is_stale),
      provider: d.provider || 'Yahoo Finance Chart v8',
      fetched_at: d.fetched_at,
      start_date: d.start_date,
      end_date: d.end_date,
      latest_observation_date: d.latest_observation_date || d.end_date,
      trading_days: d.trading_days,
      coverage_note: d.coverage_note || '',
      warnings: d.warnings || [],
      optional_providers: { yahoo_chart_v8: true, frankfurter_fx: true },
    }
  },
  refreshMarketData: async (): Promise<MarketStatusResponse> => {
    const res = await privateReq<MarketStatusResponse>('/api/market/refresh', { method: 'POST' })
    invalidateMarketDataCache()
    return res
  },
  defaultPortfolio: async () => {
    try { return await quantReq<{ weights: Record<string, number> }>('/api/portfolio/default') }
    catch { return { weights: { ...DEFAULT_SAMPLE_WEIGHTS } } }
  },
  scenarioCatalog: async () => {
    try { return await quantReq<ScenarioCatalogItem[]>('/api/scenarios/catalog') }
    catch { return SCENARIO_CATALOG }
  },
  runScenario: async (body: {
    scenario_id?: string
    custom_shocks?: FactorShock
    weights?: Record<string, number>
    propagation_steps?: number
    damping?: number
  }) => {
    try { return await quantReq<ScenarioResponse>('/api/scenarios/run', { method: 'POST', body: JSON.stringify(body) }) }
    catch {
      const data = await loadRealMarketData()
      const w = body.weights ?? DEFAULT_SAMPLE_WEIGHTS
      if (body.custom_shocks) return computeScenarioLocally(data, body.custom_shocks, w)
      const cat = SCENARIO_CATALOG.find(c => c.id === (body.scenario_id ?? 'combined_macro')) ?? SCENARIO_CATALOG[6]
      return computeScenarioLocally(data, cat.shocks, w, cat.id, cat.name, cat.description)
    }
  },
  simulate: async (body: {
    weights: Record<string, number>
    n_paths: number
    horizon_days: number
    model: 'gbm' | 'student_t' | 'garch'
    seed: number
    use_ledoit_wolf: boolean
  }) => {
    try { return await quantReq<SimulationResponse>('/api/simulate', { method: 'POST', body: JSON.stringify(body) }) }
    catch {
      const data = await loadRealMarketData()
      return runLocalMonteCarlo(data, body.weights, body)
    }
  },
  optimize: async (body: {
    min_weight: number
    max_weight: number
    transaction_cost_bps: number
    current_weights: Record<string, number>
  }) => {
    try { return await quantReq<OptimizationResponse>('/api/optimize', { method: 'POST', body: JSON.stringify(body) }) }
    catch {
      const data = await loadRealMarketData()
      return runLocalOptimization(data, body.current_weights, body.min_weight, body.max_weight, body.transaction_cost_bps)
    }
  },
  backtest: async (body: { train_days: number; rebalance_days: number; transaction_cost_bps: number }) => {
    try { return await quantReq<BacktestResponse>('/api/backtest', { method: 'POST', body: JSON.stringify(body) }) }
    catch {
      const data = await loadRealMarketData()
      return runLocalBacktest(data, body.train_days, body.rebalance_days, body.transaction_cost_bps)
    }
  },
  parsePrompt: async (prompt: string) => {
    try { return await quantReq<AnalystParseResponse>('/api/analyst/parse', { method: 'POST', body: JSON.stringify({ prompt }) }) }
    catch { return parseLocally(prompt) }
  },
  explain: async (scenario: ScenarioResponse, simulation: SimulationResponse | null) => {
    try {
      return await quantReq<AnalystExplainResponse>('/api/analyst/explain', {
        method: 'POST',
        body: JSON.stringify({ scenario, simulation }),
      })
    } catch {
      const worst = [...scenario.asset_impacts].sort((a, b) => a.portfolio_loss_contrib_pct - b.portfolio_loss_contrib_pct).slice(0, 3)
      let summary = `Under '${scenario.name}', direct factor impact is ${scenario.portfolio_first_order_pct >= 0 ? '+' : ''}${scenario.portfolio_first_order_pct.toFixed(2)}% and cascading impact is ${scenario.portfolio_cascading_pct >= 0 ? '+' : ''}${scenario.portfolio_cascading_pct.toFixed(2)}%, totaling ${scenario.portfolio_total_pct >= 0 ? '+' : ''}${scenario.portfolio_total_pct.toFixed(2)}%.`
      if (simulation) summary += ` Across ${simulation.n_paths.toLocaleString()} ${simulation.model.toUpperCase()} paths (${simulation.horizon_days}d), VaR(95%) is ${(simulation.var_95 * 100).toFixed(1)}% and CVaR(95%) is ${(simulation.cvar_95 * 100).toFixed(1)}%.`
      return {
        mode: 'deterministic',
        summary,
        top_risk_drivers: worst.map(a => `${a.symbol} (${a.sector}): ${a.total_pct >= 0 ? '+' : ''}${a.total_pct.toFixed(2)}% (${a.portfolio_loss_contrib_pct >= 0 ? '+' : ''}${a.portfolio_loss_contrib_pct.toFixed(2)}% contrib)`),
        assumptions: [
          'Historical volatility and covariance are estimated from real daily adjusted/close prices via Yahoo Finance Chart v8.',
          'Stress sensitivities and network propagation waves are transparent linear approximations, not causal forecasts.',
        ],
        limitations: [
          'GOLD (GC=F) and BRENT (BZ=F) are USD futures proxies; INR valuation converts at the latest USD/INR rate.',
          'TATAMOTORS tracks post-demerger TMPV.NS.',
          'Tail shocks and liquidity freezes in real crises can exceed simulated estimates.',
        ],
        suggested_actions: [
          'Review concentrated sector weights with the Portfolio Optimizer.',
          'Test alternative tail assumptions (Student-t vs GARCH) under Parallel Futures.',
        ],
      }
    }
  },

  // --- Auth & Account Endpoints (real server-side auth only) ---
  authStatus: async (): Promise<AuthStatusResponse> => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/status`, { credentials: 'include' })
      const ct = res.headers.get('content-type') ?? ''
      if (!res.ok || !ct.includes('application/json')) {
        return { configured: false, email_delivery_configured: false, provider: 'google', authenticated: false, user: null, csrf_token: null }
      }
      const status = (await res.json()) as AuthStatusResponse
      setCsrfToken(status.csrf_token)
      return status
    } catch {
      return { configured: false, email_delivery_configured: false, provider: 'google', authenticated: false, user: null, csrf_token: null }
    }
  },
  register: async (body: { name: string; email: string; password: string; confirm_password: string; accept_terms: boolean }) => {
    const res = await privateReq<{ user: UserProfile; csrf_token: string; email_sent: boolean; email_delivery_configured: boolean; verification_required: boolean }>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) })
    setCsrfToken(res.csrf_token)
    return res
  },
  login: async (body: { email: string; password: string }) => {
    const res = await privateReq<{ user: UserProfile; csrf_token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) })
    setCsrfToken(res.csrf_token)
    return res
  },
  verifyEmail: (token: string) =>
    privateReq<{ ok: boolean; verified: boolean }>('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ token }) }),
  resendVerification: () =>
    privateReq<{ ok: boolean; already_verified?: boolean; email_sent: boolean; email_delivery_configured: boolean }>('/api/auth/resend-verification', { method: 'POST' }),
  forgotPassword: (email: string) =>
    privateReq<{ ok: boolean; message: string; email_delivery_configured: boolean; email_sent: boolean }>('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (body: { token: string; password: string; confirm_password: string }) =>
    privateReq<{ ok: boolean; message: string }>('/api/auth/reset-password', { method: 'POST', body: JSON.stringify(body) }),
  linkGoogle: async (body: { link_token: string; password: string }) => {
    const res = await privateReq<{ user: UserProfile; csrf_token: string; linked: boolean }>('/api/auth/link-google', { method: 'POST', body: JSON.stringify(body) })
    setCsrfToken(res.csrf_token)
    return res
  },
  logout: () => privateReq<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  updateProfile: (name: string) =>
    privateReq<{ user: UserProfile }>('/api/account/profile', { method: 'PATCH', body: JSON.stringify({ name }) }),
  changePassword: async (body: { current_password?: string; new_password: string; confirm_password: string }) => {
    const res = await privateReq<{ ok: boolean; csrf_token: string; user: UserProfile }>('/api/account/password', { method: 'POST', body: JSON.stringify(body) })
    setCsrfToken(res.csrf_token)
    return res
  },
  exportAccount: () => privateReq<Record<string, unknown>>('/api/account/export'),
  deleteAccount: (body: { current_password?: string; confirm_text?: string } = {}) =>
    privateReq<{ ok: boolean; deleted: boolean }>('/api/account', { method: 'DELETE', body: JSON.stringify(body) }),

  // --- Multi-User Private Workspace Endpoints ---
  getWorkspace: () => privateReq<WorkspaceResponse>('/api/workspace'),
  updateOnboarding: (body: { completed?: boolean; skipped?: boolean }) =>
    privateReq<{ ok: boolean; user: UserProfile }>('/api/workspace/onboarding', { method: 'PATCH', body: JSON.stringify(body) }),
  createPortfolio: (body: { name: string; description?: string; base_currency?: 'INR' | 'USD'; weights?: Record<string, number>; holdings?: HoldingInput[]; source?: 'user' | 'sample_import'; clone_sample?: boolean; set_active?: boolean }) =>
    privateReq<SavedPortfolio>('/api/workspace/portfolios', { method: 'POST', body: JSON.stringify(body) }),
  updatePortfolio: (id: string, body: { name?: string; description?: string; base_currency?: 'INR' | 'USD'; weights?: Record<string, number>; holdings?: HoldingInput[]; is_active?: boolean }) =>
    privateReq<SavedPortfolio>(`/api/workspace/portfolios/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  duplicatePortfolio: (id: string) =>
    privateReq<SavedPortfolio>(`/api/workspace/portfolios/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }),
  deletePortfolio: (id: string) =>
    privateReq<{ ok: boolean }>(`/api/workspace/portfolios/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  saveScenario: (body: { name: string; scenario_id: string; shocks: FactorShock; last_result?: Record<string, unknown> }) =>
    privateReq<SavedScenario>('/api/workspace/scenarios', { method: 'POST', body: JSON.stringify(body) }),
  deleteScenario: (id: string) =>
    privateReq<{ ok: boolean }>(`/api/workspace/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  saveSimulation: (body: { model: string; n_paths: number; horizon_days: number; seed: number; portfolio_name?: string; summary: Record<string, unknown> }) =>
    privateReq<SimulationHistoryItem>('/api/workspace/simulations', { method: 'POST', body: JSON.stringify(body) }),
  saveOptimization: (body: { portfolio_name?: string; constraints: Record<string, unknown>; summary: Record<string, unknown> }) =>
    privateReq<OptimizationHistoryItem>('/api/workspace/optimizations', { method: 'POST', body: JSON.stringify(body) }),
  addWatchlist: (symbol: string) =>
    privateReq<WatchlistItem>('/api/workspace/watchlist', { method: 'POST', body: JSON.stringify({ symbol }) }),
  removeWatchlist: (symbol: string) =>
    privateReq<{ ok: boolean }>(`/api/workspace/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' }),
  updatePreferences: (body: Partial<Pick<UserPreferences, 'default_model' | 'default_horizon' | 'last_module'>>) =>
    privateReq<UserPreferences>('/api/workspace/preferences', { method: 'PATCH', body: JSON.stringify(body) }),
}
