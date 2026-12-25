import type {
  AnalystExplainResponse,
  AnalystParseResponse,
  BacktestResponse,
  DatasetSummary,
  FactorShock,
  OptimizationResponse,
  ScenarioCatalogItem,
  ScenarioResponse,
  SimulationResponse,
} from './types'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }
  return res.json() as Promise<T>
}

export const api = {
  dataSummary: () => req<DatasetSummary>('/api/data/summary'),
  defaultPortfolio: () => req<{ weights: Record<string, number> }>('/api/portfolio/default'),
  scenarioCatalog: () => req<ScenarioCatalogItem[]>('/api/scenarios/catalog'),
  runScenario: (body: {
    scenario_id?: string
    custom_shocks?: FactorShock
    weights?: Record<string, number>
    propagation_steps?: number
    damping?: number
  }) => req<ScenarioResponse>('/api/scenarios/run', { method: 'POST', body: JSON.stringify(body) }),
  simulate: (body: {
    weights: Record<string, number>
    n_paths: number
    horizon_days: number
    model: 'gbm' | 'student_t' | 'garch'
    seed: number
    use_ledoit_wolf: boolean
  }) => req<SimulationResponse>('/api/simulate', { method: 'POST', body: JSON.stringify(body) }),
  optimize: (body: {
    min_weight: number
    max_weight: number
    transaction_cost_bps: number
    current_weights: Record<string, number>
  }) => req<OptimizationResponse>('/api/optimize', { method: 'POST', body: JSON.stringify(body) }),
  backtest: (body: { train_days: number; rebalance_days: number; transaction_cost_bps: number }) =>
    req<BacktestResponse>('/api/backtest', { method: 'POST', body: JSON.stringify(body) }),
  parsePrompt: (prompt: string) =>
    req<AnalystParseResponse>('/api/analyst/parse', { method: 'POST', body: JSON.stringify({ prompt }) }),
  explain: (scenario: ScenarioResponse, simulation: SimulationResponse | null) =>
    req<AnalystExplainResponse>('/api/analyst/explain', {
      method: 'POST',
      body: JSON.stringify({ scenario, simulation }),
    }),
}
