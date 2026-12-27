import type {
  AnalystExplainResponse,
  AnalystParseResponse,
  AuthStatusResponse,
  BacktestResponse,
  ContagionFrame,
  DatasetSummary,
  FactorShock,
  NetworkEdge,
  OptimizationHistoryItem,
  OptimizationResponse,
  SavedPortfolio,
  SavedScenario,
  ScenarioAssetImpact,
  ScenarioCatalogItem,
  ScenarioResponse,
  SimulationHistoryItem,
  SimulationResponse,
  UserPreferences,
  UserProfile,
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

interface StaticSnapshot {
  dataSummary: DatasetSummary
  defaultWeights: Record<string, number>
  scenarioCatalog: ScenarioCatalogItem[]
  scenarios: Record<string, ScenarioResponse>
  simulations: Record<string, SimulationResponse>
  optimization: OptimizationResponse
  backtest: BacktestResponse
  defaultExplanation: AnalystExplainResponse
  factorExposures: Record<string, number[]>
  economicEdges: NetworkEdge[]
}

let snapshotPromise: Promise<StaticSnapshot> | null = null
let useStaticQuantMode = false

async function loadSnapshot(): Promise<StaticSnapshot> {
  if (!snapshotPromise) {
    snapshotPromise = fetch('/data/static_snapshot.json').then(r => {
      if (!r.ok) throw new Error(`Static snapshot unavailable (HTTP ${r.status})`)
      return r.json() as Promise<StaticSnapshot>
    })
  }
  return snapshotPromise
}

async function quantReq<T>(path: string, init?: RequestInit): Promise<T> {
  if (useStaticQuantMode) throw new Error('STATIC_MODE')
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...init,
  })
  const ct = res.headers.get('content-type') ?? ''
  if (!res.ok || !ct.includes('application/json')) {
    if (!API_BASE) useStaticQuantMode = true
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

// Mirrors backend/app/scenarios.py for interactive custom shocks in static mode
function computeScenarioLocally(
  snap: StaticSnapshot,
  shocks: FactorShock,
  weights: Record<string, number>,
  scenarioId = 'custom',
  name = 'Custom Multi-Factor Shock',
  description = 'User-defined multi-factor stress scenario propagated through documented asset dependencies.'
): ScenarioResponse {
  const symbols = snap.dataSummary.symbols
  const n = symbols.length
  const wSum = symbols.reduce((a, s) => a + Math.max(0, weights[s] ?? 0), 0) || 1
  const w = symbols.map(s => Math.max(0, weights[s] ?? 0) / wSum)
  const fv = [shocks.oil_pct / 10, shocks.inrusd_pct / 10, shocks.rate_bps / 100, shocks.banking_stress, shocks.tech_crash, shocks.global_recession]
  const clip = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

  const first = symbols.map(s => {
    const beta = snap.factorExposures[s] ?? [0, 0, 0, 0, 0, 0]
    return clip(beta.reduce((acc, b, i) => acc + b * fv[i], 0), -0.55, 0.55)
  })

  const idx = Object.fromEntries(symbols.map((s, i) => [s, i]))
  const adj: number[][] = Array.from({ length: n }, () => Array(n).fill(0))
  for (const e of snap.economicEdges) {
    if (e.source in idx && e.target in idx) adj[idx[e.target]][idx[e.source]] += e.weight
  }
  for (let i = 0; i < n; i++) {
    const rs = adj[i].reduce((a, v) => a + Math.abs(v), 0)
    if (rs > 1) adj[i] = adj[i].map(v => v / rs)
  }

  let cum = [...first]
  let prev = [...first]
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)
  const timeline: ContagionFrame[] = [{
    step: 0,
    label: 'Direct factor shock',
    asset_impacts_pct: Object.fromEntries(symbols.map((s, i) => [s, Number((cum[i] * 100).toFixed(2))])),
    cumulative_portfolio_pct: Number((dot(w, cum) * 100).toFixed(2)),
  }]

  for (let step = 1; step <= 4; step++) {
    const damping = Math.pow(0.45, step)
    const delta = symbols.map((_, i) => clip(damping * dot(adj[i], prev), -0.18, 0.18))
    cum = cum.map((v, i) => clip(v + delta[i], -0.65, 0.65))
    prev = delta
    timeline.push({
      step,
      label: `Contagion wave ${step}`,
      asset_impacts_pct: Object.fromEntries(symbols.map((s, i) => [s, Number((cum[i] * 100).toFixed(2))])),
      cumulative_portfolio_pct: Number((dot(w, cum) * 100).toFixed(2)),
    })
  }

  const sectorBuckets: Record<string, number[]> = {}
  const impacts: ScenarioAssetImpact[] = symbols.map((s, i) => {
    const meta = snap.dataSummary.assets[i]
    const tot = cum[i] * 100
    const fo = first[i] * 100
    const ca = (cum[i] - first[i]) * 100
    if (!sectorBuckets[meta.sector]) sectorBuckets[meta.sector] = []
    sectorBuckets[meta.sector].push(tot)
    return {
      symbol: s,
      name: meta.name,
      sector: meta.sector,
      first_order_pct: Number(fo.toFixed(2)),
      cascading_pct: Number(ca.toFixed(2)),
      total_pct: Number(tot.toFixed(2)),
      portfolio_loss_contrib_pct: Number((w[i] * tot).toFixed(2)),
      stress_score: Number(Math.min(1, Math.abs(tot) / 28).toFixed(3)),
    }
  }).sort((a, b) => a.portfolio_loss_contrib_pct - b.portfolio_loss_contrib_pct)

  const sectorVuln = Object.fromEntries(
    Object.entries(sectorBuckets).map(([k, vs]) => [k, Number((vs.reduce((a, b) => a + b, 0) / vs.length).toFixed(2))])
  )

  return {
    scenario_id: scenarioId,
    name,
    description,
    is_hypothetical: true,
    disclaimer: 'Hypothetical stress test using transparent factor sensitivities and bounded network propagation. Not a market forecast.',
    shocks,
    portfolio_first_order_pct: Number((dot(w, first) * 100).toFixed(2)),
    portfolio_cascading_pct: Number(((dot(w, cum) - dot(w, first)) * 100).toFixed(2)),
    portfolio_total_pct: Number((dot(w, cum) * 100).toFixed(2)),
    sector_vulnerability: sectorVuln,
    asset_impacts: impacts,
    contagion_timeline: timeline,
    network_edges: snap.economicEdges,
  }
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
    confidence_note: 'Parsed deterministically in browser fallback mode. Human review required before execution.',
    extracted_clauses: clauses,
    requires_review: true,
    explanation_preview: `Ready to simulate Oil ${oil_pct >= 0 ? '+' : ''}${oil_pct}%, INR ${inrusd_pct >= 0 ? '+' : ''}${inrusd_pct}%, Rates ${rate_bps >= 0 ? '+' : ''}${rate_bps} bps.`,
  }
}

export const api = {
  // --- Public Quantitative Endpoints (with verified static snapshot fallback) ---
  dataSummary: async () => {
    try { return await quantReq<DatasetSummary>('/api/data/summary') }
    catch { return (await loadSnapshot()).dataSummary }
  },
  defaultPortfolio: async () => {
    try { return await quantReq<{ weights: Record<string, number> }>('/api/portfolio/default') }
    catch { return { weights: (await loadSnapshot()).defaultWeights } }
  },
  scenarioCatalog: async () => {
    try { return await quantReq<ScenarioCatalogItem[]>('/api/scenarios/catalog') }
    catch { return (await loadSnapshot()).scenarioCatalog }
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
      const snap = await loadSnapshot()
      if (body.custom_shocks) return computeScenarioLocally(snap, body.custom_shocks, body.weights ?? snap.defaultWeights)
      const sid = body.scenario_id ?? 'combined_macro'
      if (body.weights) {
        const cat = snap.scenarioCatalog.find(c => c.id === sid)
        if (cat) return computeScenarioLocally(snap, cat.shocks, body.weights, cat.id, cat.name, cat.description)
      }
      return snap.scenarios[sid] ?? snap.scenarios.combined_macro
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
      const snap = await loadSnapshot()
      return snap.simulations[body.model] ?? snap.simulations.student_t
    }
  },
  optimize: async (body: {
    min_weight: number
    max_weight: number
    transaction_cost_bps: number
    current_weights: Record<string, number>
  }) => {
    try { return await quantReq<OptimizationResponse>('/api/optimize', { method: 'POST', body: JSON.stringify(body) }) }
    catch { return (await loadSnapshot()).optimization }
  },
  backtest: async (body: { train_days: number; rebalance_days: number; transaction_cost_bps: number }) => {
    try { return await quantReq<BacktestResponse>('/api/backtest', { method: 'POST', body: JSON.stringify(body) }) }
    catch { return (await loadSnapshot()).backtest }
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
      const snap = await loadSnapshot()
      const worst = [...scenario.asset_impacts].sort((a, b) => a.portfolio_loss_contrib_pct - b.portfolio_loss_contrib_pct).slice(0, 3)
      let summary = `Under '${scenario.name}', direct factor impact is ${scenario.portfolio_first_order_pct >= 0 ? '+' : ''}${scenario.portfolio_first_order_pct.toFixed(2)}% and cascading impact is ${scenario.portfolio_cascading_pct >= 0 ? '+' : ''}${scenario.portfolio_cascading_pct.toFixed(2)}%, totaling ${scenario.portfolio_total_pct >= 0 ? '+' : ''}${scenario.portfolio_total_pct.toFixed(2)}%.`
      if (simulation) summary += ` Across ${simulation.n_paths.toLocaleString()} ${simulation.model.toUpperCase()} paths (${simulation.horizon_days}d), VaR(95%) is ${(simulation.var_95 * 100).toFixed(1)}% and CVaR(95%) is ${(simulation.cvar_95 * 100).toFixed(1)}%.`
      return {
        ...snap.defaultExplanation,
        summary,
        top_risk_drivers: worst.map(a => `${a.symbol} (${a.sector}): ${a.total_pct >= 0 ? '+' : ''}${a.total_pct.toFixed(2)}% (${a.portfolio_loss_contrib_pct >= 0 ? '+' : ''}${a.portfolio_loss_contrib_pct.toFixed(2)}% contrib)`),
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
  createPortfolio: (body: { name: string; description?: string; weights?: Record<string, number>; clone_sample?: boolean; set_active?: boolean }) =>
    privateReq<SavedPortfolio>('/api/workspace/portfolios', { method: 'POST', body: JSON.stringify(body) }),
  updatePortfolio: (id: string, body: { name?: string; description?: string; weights?: Record<string, number>; is_active?: boolean }) =>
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
  updatePreferences: (body: Partial<Pick<UserPreferences, 'default_model' | 'default_horizon' | 'last_module'>>) =>
    privateReq<UserPreferences>('/api/workspace/preferences', { method: 'PATCH', body: JSON.stringify(body) }),
}
