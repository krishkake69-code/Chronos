import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  Globe,
  MoreHorizontal,
  Play,
  RotateCcw,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react'
import { api } from './api'
import {
  AllocationBarChart,
  BacktestChart,
  DrawdownChart,
  FanChart,
  FrontierChart,
  HistogramChart,
  ReplayChart,
  SectorImpactChart,
} from './components/Charts'
import { DigitalTwin3D } from './components/DigitalTwin3D'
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

type ViewId =
  | 'overview'
  | 'universe'
  | 'scenario'
  | 'futures'
  | 'optimizer'
  | 'timemachine'
  | 'backtest'
  | 'analyst'
  | 'methodology'

const DOCK_ITEMS: { id: ViewId; label: string; short: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Overview', short: 'Home', icon: Compass },
  { id: 'universe', label: 'Financial Universe', short: 'Universe', icon: Globe },
  { id: 'scenario', label: 'Scenario Lab', short: 'Scenarios', icon: ShieldAlert },
  { id: 'futures', label: 'Parallel Futures', short: 'Futures', icon: TrendingUp },
  { id: 'optimizer', label: 'Portfolio Optimizer', short: 'Optimizer', icon: Cpu },
  { id: 'timemachine', label: 'Historical Time Machine', short: 'Replay', icon: Clock },
  { id: 'backtest', label: 'Backtesting', short: 'Backtest', icon: BarChart3 },
  { id: 'analyst', label: 'AI Risk Analyst', short: 'Analyst', icon: Bot },
  { id: 'methodology', label: 'Methodology', short: 'Docs', icon: BookOpen },
]

const ZERO_SHOCK: FactorShock = {
  oil_pct: 0,
  inrusd_pct: 0,
  rate_bps: 0,
  banking_stress: 0,
  tech_crash: 0,
  global_recession: 0,
}

const DEMO_CAPTIONS = [
  '',
  'Entering the interconnected ecosystem · Oil, FX & Rate shock propagating',
  'Simulating 10,000 fat-tailed Student-t futures with Ledoit-Wolf covariance',
  'Optimizing CVaR-minimized & robust allocations under identical constraints',
  'Verifying zero-lookahead walk-forward performance & VaR exceptions',
  'Guided demonstration complete · All metrics computed live from the engine',
]

const pctRaw = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`
const pct = (v: number, digits = 1) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%`

export default function App() {
  const [view, setView] = useState<ViewId>('overview')
  const [introMounted, setIntroMounted] = useState<boolean>(true)
  const [introExiting, setIntroExiting] = useState<boolean>(false)
  const [introMinDone, setIntroMinDone] = useState<boolean>(false)
  const introTimerRef = useRef<number | null>(null)
  const introExitRef = useRef<number | null>(null)
  const initStartedRef = useRef<boolean>(false)

  const [data, setData] = useState<DatasetSummary | null>(null)
  const [weights, setWeights] = useState<Record<string, number>>({})
  const [catalog, setCatalog] = useState<ScenarioCatalogItem[]>([])
  const [scenario, setScenario] = useState<ScenarioResponse | null>(null)
  const [contagionStep, setContagionStep] = useState(4)
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>('HDFCBANK')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [moreOpen, setMoreOpen] = useState(false)
  const [mobileAssetSheet, setMobileAssetSheet] = useState(false)
  const [customShock, setCustomShock] = useState<FactorShock>({
    oil_pct: 40,
    inrusd_pct: 10,
    rate_bps: 150,
    banking_stress: 0,
    tech_crash: 0,
    global_recession: 0,
  })

  const [sim, setSim] = useState<SimulationResponse | null>(null)
  const [simModel, setSimModel] = useState<'gbm' | 'student_t' | 'garch'>('student_t')
  const [simPaths, setSimPaths] = useState(10000)
  const [simHorizon, setSimHorizon] = useState(252)

  const [opt, setOpt] = useState<OptimizationResponse | null>(null)
  const [compareOptId, setCompareOptId] = useState('cvar_min')
  const [maxW, setMaxW] = useState(0.35)
  const [txBps, setTxBps] = useState(10)

  const [bt, setBt] = useState<BacktestResponse | null>(null)
  const [prompt, setPrompt] = useState('Oil rises 40%, INR depreciates 10%, and interest rates rise 150 basis points.')
  const [parsed, setParsed] = useState<AnalystParseResponse | null>(null)
  const [explanation, setExplanation] = useState<AnalystExplainResponse | null>(null)

  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [demoStep, setDemoStep] = useState(0)
  const demoCancelRef = useRef(false)
  const [replayIdx, setReplayIdx] = useState(375)

  // Play intro once per fresh document load (StrictMode-safe; no storage flags)
  useEffect(() => {
    if (introTimerRef.current !== null) return
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const durationMs = reduced ? 350 : 1700
    introTimerRef.current = window.setTimeout(() => {
      setIntroMinDone(true)
    }, durationMs)
    return () => {
      if (introTimerRef.current !== null) {
        window.clearTimeout(introTimerRef.current)
        introTimerRef.current = null
      }
      if (introExitRef.current !== null) {
        window.clearTimeout(introExitRef.current)
        introExitRef.current = null
      }
    }
  }, [])

  // Dismiss overlay only when BOTH intro sequence and essential data init finish
  useEffect(() => {
    if (!introMounted || introExiting) return
    if (introMinDone && data) {
      setIntroExiting(true)
      introExitRef.current = window.setTimeout(() => {
        setIntroMounted(false)
      }, 450)
    }
  }, [introMinDone, data, introMounted, introExiting])

  const loadInitialData = async () => {
    setError(null)
    try {
      const [d, p, c] = await Promise.all([api.dataSummary(), api.defaultPortfolio(), api.scenarioCatalog()])
      setData(d)
      setWeights(p.weights)
      setCatalog(c)
      const sc = await api.runScenario({ scenario_id: 'combined_macro', weights: p.weights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)
    } catch (e) {
      setError(String(e))
    }
  }

  useEffect(() => {
    if (initStartedRef.current) return
    initStartedRef.current = true
    void loadInitialData()
  }, [])

  const runScenario = async (id?: string, shocks?: FactorShock) => {
    setBusy('Propagating shock…')
    setError(null)
    try {
      const sc = await api.runScenario({ scenario_id: id, custom_shocks: shocks, weights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)
      setExplanation(await api.explain(sc, sim))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  const runSim = async () => {
    setBusy(`Simulating ${simPaths.toLocaleString()} paths…`)
    setError(null)
    try {
      const res = await api.simulate({
        weights,
        n_paths: simPaths,
        horizon_days: simHorizon,
        model: simModel,
        seed: 42,
        use_ledoit_wolf: true,
      })
      setSim(res)
      if (scenario) setExplanation(await api.explain(scenario, res))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  const runOpt = async () => {
    setBusy('Optimizing…')
    setError(null)
    try {
      setOpt(await api.optimize({ min_weight: 0, max_weight: maxW, transaction_cost_bps: txBps, current_weights: weights }))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  const runBacktest = async () => {
    setBusy('Running backtest…')
    setError(null)
    try {
      setBt(await api.backtest({ train_days: 252, rebalance_days: 21, transaction_cost_bps: txBps }))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  const runGuidedDemo = async () => {
    demoCancelRef.current = false
    setError(null)
    setDemoStep(1)
    setView('universe')
    try {
      const sc = await api.runScenario({ scenario_id: 'combined_macro', weights })
      if (demoCancelRef.current) return
      setScenario(sc)
      setContagionStep(0)
      for (let s = 1; s < sc.contagion_timeline.length; s++) {
        await new Promise(r => setTimeout(r, 420))
        if (demoCancelRef.current) return
        setContagionStep(s)
      }
      setDemoStep(2)
      setView('futures')
      const simRes = await api.simulate({ weights, n_paths: 10000, horizon_days: 252, model: 'student_t', seed: 42, use_ledoit_wolf: true })
      if (demoCancelRef.current) return
      setSim(simRes)
      setDemoStep(3)
      setView('optimizer')
      const optRes = await api.optimize({ min_weight: 0, max_weight: 0.35, transaction_cost_bps: 10, current_weights: weights })
      if (demoCancelRef.current) return
      setOpt(optRes)
      setDemoStep(4)
      setView('backtest')
      const btRes = await api.backtest({ train_days: 252, rebalance_days: 21, transaction_cost_bps: 10 })
      if (demoCancelRef.current) return
      setBt(btRes)
      setExplanation(await api.explain(sc, simRes))
      setDemoStep(5)
    } catch (e) {
      setError(String(e))
    }
  }

  const resetAll = async () => {
    demoCancelRef.current = true
    setDemoStep(0)
    setCustomShock(ZERO_SHOCK)
    const p = await api.defaultPortfolio()
    setWeights(p.weights)
    const sc = await api.runScenario({ scenario_id: 'combined_macro', weights: p.weights })
    setScenario(sc)
    setContagionStep(sc.contagion_timeline.length - 1)
    setView('overview')
  }

  const selectedAsset = data?.assets.find(a => a.symbol === selectedSymbol) ?? null
  const selectedImpact = scenario?.asset_impacts.find(a => a.symbol === selectedSymbol) ?? null
  const currentProfile = opt?.portfolios.find(p => p.id === 'current')
  const comparedProfile = opt?.portfolios.find(p => p.id === compareOptId) ?? opt?.portfolios.find(p => p.id === 'cvar_min')
  const isSpatial = view === 'overview' || view === 'universe'

  const introOverlay = introMounted ? (
    <div
      className={`intro-overlay fixed inset-0 z-[80] flex flex-col items-center justify-center bg-[#050507] ${introExiting ? 'intro-exiting' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="intro-ring relative w-44 h-44 rounded-full border border-[#D8B77A]/50 flex items-center justify-center">
        <div className="w-32 h-32 rounded-full border border-[#F5F1E8]/15" />
        <span className="absolute -top-1 w-2 h-2 rounded-full bg-[#D8B77A]" />
      </div>
      <div className="intro-wordmark font-display text-3xl sm:text-4xl text-[#F5F1E8] mt-8">CHRONOS</div>
      <div className="text-xs tracking-[0.22em] text-[#D8B77A]/90 mt-2 uppercase">See Risk Before It Spreads.</div>
      {!data && introMinDone && !error && (
        <div className="text-[11px] tracking-[0.18em] text-[#8E919B] mt-6 animate-pulse">Synchronizing universe…</div>
      )}
      {!data && error && (
        <div className="mt-6 flex flex-col items-center gap-3 px-6 text-center max-w-md">
          <p className="text-xs text-[#FF657C]">Initialization failed: {error}</p>
          <button
            type="button"
            onClick={() => { void loadInitialData() }}
            className="px-4 py-1.5 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold hover:brightness-110"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  ) : null

  if (!data) {
    return (
      <div className="min-h-screen bg-[#050507] text-[#F5F1E8]">
        {introOverlay}
      </div>
    )
  }

  return (
    <div className="universe-grain min-h-screen bg-[#050507] text-[#F5F1E8] relative">
      {/* Automatic Cinematic Opening Sequence */}
      {introOverlay}

      {/* Minimal Floating Top Bar */}
      <header className="fixed top-0 left-0 right-0 z-40 flex items-center justify-between gap-3 px-4 sm:px-7 py-3.5 bg-gradient-to-b from-[#050507]/95 via-[#050507]/65 to-transparent">
        <button type="button" onClick={() => setView('overview')} className="flex items-center gap-2.5 text-left">
          <span className="w-2 h-2 rounded-full bg-[#D8B77A]" />
          <span className="font-display text-base tracking-[0.22em] text-[#F5F1E8]">CHRONOS</span>
          <span className="hidden md:inline text-[10.5px] text-[#8E919B] border-l border-white/15 pl-2.5">
            {scenario?.name ?? 'Financial Universe'}
          </span>
        </button>

        <div className="flex items-center gap-2 text-[11px]">
          <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full border border-[#D8B77A]/25 text-[#D8B77A]/90 bg-[#101014]/60">
            Offline Synthetic Sample
          </span>
          {busy && <span className="text-[#D8B77A] animate-pulse">{busy}</span>}
          {error && <span className="text-[#FF657C] truncate max-w-[160px]">{error}</span>}
          <button
            type="button"
            onClick={runGuidedDemo}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D8B77A] text-[#050507] font-semibold hover:brightness-110 transition"
          >
            <Play className="w-3 h-3 fill-current" /> 90s Demo
          </button>
          <button
            type="button"
            onClick={resetAll}
            aria-label="Reset experience"
            className="p-1.5 rounded-full border border-white/12 text-[#F5F1E8] hover:border-[#D8B77A]/60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Guided Demo Floating Caption */}
      {demoStep > 0 && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 spatial-panel rounded-full px-4 py-1.5 flex items-center gap-3 text-[11px] max-w-[92vw]">
          <span className="text-[#D8B77A] font-medium truncate">{DEMO_CAPTIONS[demoStep]}</span>
          <button type="button" onClick={() => { demoCancelRef.current = true; setDemoStep(0) }} aria-label="Close demo caption" className="text-[#8E919B] hover:text-[#F5F1E8]">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* FULL-VIEWPORT SPATIAL UNIVERSE (Overview & Financial Universe) */}
      {isSpatial ? (
        <main className="relative w-full h-[100dvh] overflow-hidden">
          <DigitalTwin3D
            fullViewport
            assets={data.assets}
            edges={scenario?.network_edges ?? []}
            weights={weights}
            scenario={scenario}
            contagionStep={contagionStep}
            selectedSymbol={selectedSymbol}
            onSelect={sym => {
              setSelectedSymbol(sym)
              setInspectorOpen(true)
              if (typeof window !== 'undefined' && window.innerWidth < 768) setMobileAssetSheet(true)
            }}
          />

          {/* Mobile compact financial context strip (safely above bottom nav) */}
          <div className="md:hidden fixed bottom-[82px] left-3 right-3 z-20 spatial-panel rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[9.5px] tracking-[0.18em] text-[#D8B77A] uppercase truncate">{scenario?.name ?? 'Active Shock'}</div>
              <div className="flex items-baseline gap-2.5 tabular mt-0.5">
                <span className={`text-base font-semibold ${(scenario?.portfolio_total_pct ?? 0) < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                  {scenario ? pctRaw(scenario.portfolio_total_pct) : '—'}
                </span>
                <span className="text-[11px] text-[#8E919B]">Wave {contagionStep}/{scenario ? scenario.contagion_timeline.length - 1 : 4}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileAssetSheet(true)}
              className="shrink-0 min-h-[38px] px-3 rounded-full border border-[#D8B77A]/45 bg-[#D8B77A]/12 text-[#D8B77A] text-[11px] font-semibold"
            >
              {selectedAsset?.symbol ?? 'Inspect'}
            </button>
          </div>

          {/* Editorial Title & Primary Callout (Overview only) */}
          {view === 'overview' && (
            <div className="pointer-events-none hidden lg:block fixed bottom-24 left-7 z-20 max-w-sm">
              <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase mb-1.5">The Financial Universe</div>
              <h1 className="font-display text-4xl leading-[1.08] text-[#F5F1E8]">
                See risk before it spreads.
              </h1>
              <div className="mt-4 flex items-center gap-6 tabular">
                <div>
                  <div className="text-[10px] tracking-widest text-[#8E919B] uppercase">Scenario Impact</div>
                  <div className={`text-xl font-semibold ${(scenario?.portfolio_total_pct ?? 0) < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                    {scenario ? pctRaw(scenario.portfolio_total_pct) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] tracking-widest text-[#8E919B] uppercase">CVaR (95%)</div>
                  <div className="text-xl font-semibold text-[#F5F1E8]">
                    {sim ? `${(sim.cvar_95 * 100).toFixed(1)}%` : '—'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setView('scenario')}
                  className="pointer-events-auto inline-flex items-center gap-1 text-xs text-[#D8B77A] hover:underline"
                >
                  Stress Lab <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Collapsible Floating Right Asset Inspector */}
          {inspectorOpen && selectedAsset && (
            <aside className="hidden md:flex fixed top-20 right-6 z-20 w-72 spatial-panel rounded-2xl p-4 flex-col gap-3 text-xs">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[10px] tracking-[0.2em] text-[#D8B77A] uppercase">{selectedAsset.sector}</div>
                  <div className="font-display text-xl text-[#F5F1E8] mt-0.5">{selectedAsset.symbol}</div>
                  <div className="text-[11px] text-[#8E919B]">{selectedAsset.name}</div>
                </div>
                <button type="button" onClick={() => setInspectorOpen(false)} aria-label="Collapse inspector" className="text-[#8E919B] hover:text-[#F5F1E8]">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="editorial-rule pt-3 grid grid-cols-2 gap-y-2.5 gap-x-3 tabular">
                <div>
                  <div className="text-[10px] text-[#8E919B]">Exposure</div>
                  <div className="text-sm font-semibold">{((weights[selectedAsset.symbol] ?? 0) * 100).toFixed(1)}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#8E919B]">Shock Impact</div>
                  <div className={`text-sm font-semibold ${(selectedImpact?.total_pct ?? 0) < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                    {selectedImpact ? pctRaw(selectedImpact.total_pct) : '0.00%'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#8E919B]">Annual Vol</div>
                  <div className="text-sm">{((data.annual_vol[selectedAsset.symbol] ?? 0) * 100).toFixed(1)}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-[#8E919B]">Max Drawdown</div>
                  <div className="text-sm text-[#FF657C]">{((data.max_drawdown[selectedAsset.symbol] ?? 0) * 100).toFixed(1)}%</div>
                </div>
              </div>
              {scenario && (
                <div className="editorial-rule pt-3 flex flex-col gap-1.5">
                  <div className="flex justify-between text-[10.5px]">
                    <span className="text-[#8E919B]">Wave {contagionStep} · {scenario.contagion_timeline[contagionStep]?.label}</span>
                    <span className="tabular text-[#D8B77A]">{pctRaw(scenario.contagion_timeline[contagionStep]?.cumulative_portfolio_pct ?? 0)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={scenario.contagion_timeline.length - 1}
                    value={contagionStep}
                    onChange={e => setContagionStep(Number(e.target.value))}
                    className="w-full accent-[#D8B77A]"
                  />
                </div>
              )}
            </aside>
          )}
        </main>
      ) : (
        /* BESPOKE EDITORIAL MODULE WORKSPACES */
        <main key={view} className="spatial-enter min-h-screen pt-20 pb-28 px-5 sm:px-10 max-w-[1360px] mx-auto flex flex-col gap-8">
          {/* SCENARIO LAB */}
          {view === 'scenario' && (
            <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-10">
              <div className="flex flex-col gap-5">
                <div>
                  <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Experiment Control Room</div>
                  <h1 className="font-display text-3xl mt-1">Scenario Lab</h1>
                </div>
                <div className="flex flex-col divide-y divide-white/8">
                  {catalog.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => { setCustomShock(c.shocks); runScenario(c.id) }}
                      className={`text-left py-3 transition ${scenario?.scenario_id === c.id ? 'text-[#D8B77A]' : 'text-[#F5F1E8]/80 hover:text-[#F5F1E8]'}`}
                    >
                      <div className="text-sm font-medium">{c.name}</div>
                      <div className="text-[11px] text-[#8E919B] mt-0.5">{c.description}</div>
                    </button>
                  ))}
                </div>
                <div className="editorial-rule pt-4 flex flex-col gap-3">
                  {([
                    ['oil_pct', 'Oil Price (%)', -60, 100, 5],
                    ['inrusd_pct', 'INR Depreciation (%)', -15, 25, 1],
                    ['rate_bps', 'Policy Rate (bps)', -200, 300, 25],
                    ['banking_stress', 'Banking Stress', 0, 1, 0.05],
                    ['tech_crash', 'Tech Collapse', 0, 1, 0.05],
                    ['global_recession', 'Global Recession', 0, 1, 0.05],
                  ] as const).map(([key, label, min, max, step]) => (
                    <label key={key} className="flex flex-col gap-1 text-xs">
                      <div className="flex justify-between tabular">
                        <span className="text-[#8E919B]">{label}</span>
                        <span className="text-[#F5F1E8]">{customShock[key]}</span>
                      </div>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={customShock[key]}
                        onChange={e => setCustomShock(p => ({ ...p, [key]: Number(e.target.value) }))}
                        className="accent-[#D8B77A]"
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    onClick={() => runScenario('custom', customShock)}
                    className="mt-2 py-2.5 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold hover:brightness-110"
                  >
                    Propagate Custom Shock
                  </button>
                </div>
              </div>

              {scenario && (
                <div className="flex flex-col gap-6">
                  <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
                    <div>
                      <div className="text-xs text-[#8E919B]">{scenario.disclaimer}</div>
                      <h2 className="font-display text-2xl mt-1">{scenario.name}</h2>
                    </div>
                    <div className="text-right tabular">
                      <div className={`font-display text-5xl ${(scenario.portfolio_total_pct) < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                        {pctRaw(scenario.portfolio_total_pct)}
                      </div>
                      <div className="text-[11px] text-[#8E919B] mt-1">
                        Direct {pctRaw(scenario.portfolio_first_order_pct)} · Cascade {pctRaw(scenario.portfolio_cascading_pct)}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <h3 className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase mb-3">Sector Impact</h3>
                      <SectorImpactChart sectors={scenario.sector_vulnerability} />
                    </div>
                    <div className="overflow-auto">
                      <h3 className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase mb-3">Asset Attribution</h3>
                      <table className="w-full text-xs tabular text-left">
                        <thead className="text-[#8E919B]">
                          <tr><th className="py-1.5">Asset</th><th className="py-1.5">Total</th><th className="py-1.5 text-right">Contrib</th></tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {scenario.asset_impacts.map(a => (
                            <tr key={a.symbol}>
                              <td className="py-2 font-medium">{a.symbol}</td>
                              <td className={`py-2 ${a.total_pct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>{pctRaw(a.total_pct)}</td>
                              <td className={`py-2 text-right ${a.portfolio_loss_contrib_pct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>{pctRaw(a.portfolio_loss_contrib_pct)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PARALLEL FUTURES */}
          {view === 'futures' && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
                <div>
                  <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Stochastic Engine</div>
                  <h1 className="font-display text-3xl mt-1">Parallel Futures</h1>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select value={simModel} onChange={e => setSimModel(e.target.value as 'gbm' | 'student_t' | 'garch')} className="rounded-full border border-white/12 bg-[#101014] px-3 py-1.5">
                    <option value="student_t">Student-t (df=5)</option>
                    <option value="gbm">GBM</option>
                    <option value="garch">GARCH(1,1)</option>
                  </select>
                  <select value={simPaths} onChange={e => setSimPaths(Number(e.target.value))} className="rounded-full border border-white/12 bg-[#101014] px-3 py-1.5">
                    <option value={2000}>2,000 paths</option>
                    <option value={5000}>5,000 paths</option>
                    <option value={10000}>10,000 paths</option>
                  </select>
                  <select value={simHorizon} onChange={e => setSimHorizon(Number(e.target.value))} className="rounded-full border border-white/12 bg-[#101014] px-3 py-1.5">
                    <option value={63}>63d</option>
                    <option value={126}>126d</option>
                    <option value={252}>252d</option>
                  </select>
                  <button type="button" onClick={runSim} className="px-4 py-1.5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                    Simulate
                  </button>
                </div>
              </div>

              {sim ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-6 tabular pb-4 border-b border-white/10">
                    {[
                      ['Expected Return', pct(sim.expected_return_annual), 'text-[#42D6A4]'],
                      ['Volatility', `${(sim.volatility_annual * 100).toFixed(1)}%`, 'text-[#F5F1E8]'],
                      ['Sharpe', sim.sharpe_ratio.toFixed(2), 'text-[#D8B77A]'],
                      ['VaR 95%', `${(sim.var_95 * 100).toFixed(1)}%`, 'text-[#F5F1E8]'],
                      ['CVaR 95%', `${(sim.cvar_95 * 100).toFixed(1)}%`, 'text-[#FF657C]'],
                      ['CVaR 99%', `${(sim.cvar_99 * 100).toFixed(1)}%`, 'text-[#FF657C]'],
                    ].map(([k, v, cls]) => (
                      <div key={k}>
                        <div className="text-[10.5px] text-[#8E919B] uppercase tracking-wider">{k}</div>
                        <div className={`font-display text-3xl mt-1 ${cls}`}>{v}</div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
                    <div className="xl:col-span-2">
                      <div className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase mb-2">Percentile Trajectories ({sim.n_paths.toLocaleString()} paths)</div>
                      <FanChart sim={sim} />
                    </div>
                    <div>
                      <div className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase mb-2">Terminal Distribution</div>
                      <HistogramChart sim={sim} />
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-16 text-center text-sm text-[#8E919B]">Select parameters and click <span className="text-[#D8B77A]">Simulate</span> to render correlated trajectories.</div>
              )}
            </div>
          )}

          {/* PORTFOLIO OPTIMIZER */}
          {view === 'optimizer' && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
                <div>
                  <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Constrained Allocation</div>
                  <h1 className="font-display text-3xl mt-1">Portfolio Optimizer</h1>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-2 text-[#8E919B]">
                    Max Weight <input type="range" min={0.15} max={0.6} step={0.05} value={maxW} onChange={e => setMaxW(Number(e.target.value))} className="accent-[#D8B77A]" />
                    <span className="tabular text-[#F5F1E8]">{Math.round(maxW * 100)}%</span>
                  </label>
                  <button type="button" onClick={runOpt} className="px-4 py-1.5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                    Optimize
                  </button>
                </div>
              </div>

              {opt ? (
                <>
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-10">
                    <div>
                      <div className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase mb-2">Efficient Frontier</div>
                      <FrontierChart opt={opt} />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase">Current vs Optimized</span>
                        <select value={compareOptId} onChange={e => setCompareOptId(e.target.value)} className="rounded-full border border-white/12 bg-[#101014] px-3 py-1 text-xs">
                          {opt.portfolios.filter(p => p.id !== 'current').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </div>
                      {currentProfile && comparedProfile && (
                        <AllocationBarChart symbols={opt.symbols} current={currentProfile.weights} optimized={comparedProfile.weights} />
                      )}
                    </div>
                  </div>
                  <div className="editorial-rule pt-4 overflow-auto">
                    <table className="w-full text-xs text-left tabular">
                      <thead className="text-[#8E919B]">
                        <tr><th className="py-2">Strategy</th><th className="py-2">Return</th><th className="py-2">Vol</th><th className="py-2">Sharpe</th><th className="py-2">CVaR95</th><th className="py-2">Tx Cost</th></tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {opt.portfolios.map(p => (
                          <tr key={p.id}>
                            <td className="py-2.5 font-medium text-[#F5F1E8]">{p.name}</td>
                            <td className="py-2.5 text-[#42D6A4]">{(p.expected_return_annual * 100).toFixed(1)}%</td>
                            <td className="py-2.5">{(p.volatility_annual * 100).toFixed(1)}%</td>
                            <td className="py-2.5 text-[#D8B77A]">{p.sharpe_ratio.toFixed(2)}</td>
                            <td className="py-2.5 text-[#FF657C]">{(p.cvar_95_annual * 100).toFixed(1)}%</td>
                            <td className="py-2.5 text-[#8E919B]">{p.tx_cost_pct.toFixed(2)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="py-16 text-center text-sm text-[#8E919B]">Click <span className="text-[#D8B77A]">Optimize</span> to compare portfolios under identical assumptions.</div>
              )}
            </div>
          )}

          {/* HISTORICAL TIME MACHINE */}
          {view === 'timemachine' && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
                <div>
                  <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Regime Replay</div>
                  <h1 className="font-display text-3xl mt-1">Historical Time Machine</h1>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <button type="button" onClick={() => setReplayIdx(172)} className="px-3 py-1 rounded-full border border-[#FF657C]/40 text-[#FF657C]">Banking D172</button>
                  <button type="button" onClick={() => setReplayIdx(375)} className="px-3 py-1 rounded-full border border-[#D8B77A]/40 text-[#D8B77A]">Oil &amp; FX D375</button>
                  <button type="button" onClick={() => setReplayIdx(560)} className="px-3 py-1 rounded-full border border-white/20 text-[#F5F1E8]">Tech D560</button>
                </div>
              </div>
              <ReplayChart dates={data.dates} prices={data.prices} symbols={['NIFTY50', 'HDFCBANK', 'TCS', 'GOLD', 'BRENT']} idx={replayIdx} />
              <div className="flex items-center gap-4">
                <span className="text-xs font-medium text-[#D8B77A] tabular w-24">{data.dates[replayIdx]}</span>
                <input type="range" min={0} max={data.trading_days - 1} value={replayIdx} onChange={e => setReplayIdx(Number(e.target.value))} className="flex-1 accent-[#D8B77A]" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-4 text-xs tabular editorial-rule pt-5">
                {data.symbols.map(sym => {
                  const ret = ((data.prices[sym][replayIdx] / data.prices[sym][0]) - 1) * 100
                  return (
                    <div key={sym}>
                      <div className="text-[#8E919B]">{sym}</div>
                      <div className="text-base font-medium mt-0.5">{data.prices[sym][replayIdx].toLocaleString()}</div>
                      <div className={`text-[11px] ${ret < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>{pctRaw(ret, 1)}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* BACKTESTING */}
          {view === 'backtest' && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
                <div>
                  <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Out-of-Sample Research</div>
                  <h1 className="font-display text-3xl mt-1">Walk-Forward Backtesting</h1>
                </div>
                <button type="button" onClick={runBacktest} className="px-4 py-1.5 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold">
                  Run Validation
                </button>
              </div>
              {bt ? (
                <>
                  <BacktestChart strategies={bt.strategies} dates={bt.test_dates} />
                  <DrawdownChart strategies={bt.strategies} dates={bt.test_dates} />
                  <p className="text-xs text-[#8E919B]">{bt.honest_assessment}</p>
                  <div className="editorial-rule pt-4 overflow-auto">
                    <table className="w-full text-xs text-left tabular">
                      <thead className="text-[#8E919B]">
                        <tr><th className="py-2">Strategy</th><th className="py-2">Return</th><th className="py-2">Vol</th><th className="py-2">Sharpe</th><th className="py-2">Max DD</th><th className="py-2">VaR95 Exc.</th></tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {bt.strategies.map(s => (
                          <tr key={s.strategy}>
                            <td className="py-2.5 font-medium">{s.strategy}</td>
                            <td className="py-2.5 text-[#42D6A4]">{(s.annual_return * 100).toFixed(1)}%</td>
                            <td className="py-2.5">{(s.annual_vol * 100).toFixed(1)}%</td>
                            <td className="py-2.5 text-[#D8B77A]">{s.sharpe_ratio.toFixed(2)}</td>
                            <td className="py-2.5 text-[#FF657C]">{(s.max_drawdown * 100).toFixed(1)}%</td>
                            <td className="py-2.5">{s.var95_exceptions} ({(s.var95_exception_rate * 100).toFixed(1)}%)</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="py-16 text-center text-sm text-[#8E919B]">Click <span className="text-[#D8B77A]">Run Validation</span> for strict zero-lookahead evaluation.</div>
              )}
            </div>
          )}

          {/* AI RISK ANALYST */}
          {view === 'analyst' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
              <div className="flex flex-col gap-4">
                <div>
                  <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Scenario Interpreter</div>
                  <h1 className="font-display text-3xl mt-1">AI Risk Analyst</h1>
                </div>
                <textarea
                  value={prompt}
                  onChange={e => setPrompt(e.target.value)}
                  rows={4}
                  className="rounded-xl border border-white/12 bg-[#101014] p-4 text-sm text-[#F5F1E8] focus:border-[#D8B77A]"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={async () => setParsed(await api.parsePrompt(prompt))} className="px-4 py-2 rounded-full border border-[#D8B77A]/50 text-[#D8B77A] text-xs font-semibold">
                    Parse Parameters
                  </button>
                  {parsed && (
                    <button type="button" onClick={() => { setCustomShock(parsed.parsed_shocks); runScenario('custom', parsed.parsed_shocks) }} className="px-4 py-2 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold">
                      Approve &amp; Execute
                    </button>
                  )}
                </div>
                {parsed && (
                  <div className="editorial-rule pt-4 text-xs flex flex-col gap-1.5">
                    <div className="text-[#D8B77A] font-medium">Review Required · Deterministic Parser</div>
                    {parsed.extracted_clauses.map((c, i) => <div key={i} className="text-[#F5F1E8]/85">— {c}</div>)}
                    <div className="text-[#8E919B] mt-1">{parsed.confidence_note}</div>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-4 text-sm leading-relaxed">
                <div className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase">Grounded Explanation</div>
                {explanation ? (
                  <>
                    <p className="text-[#F5F1E8]/90">{explanation.summary}</p>
                    <div className="editorial-rule pt-4 text-xs flex flex-col gap-1.5">
                      <div className="text-[#D8B77A] font-medium">Primary Drivers</div>
                      {explanation.top_risk_drivers.map((d, i) => <div key={i} className="text-[#F5F1E8]/80">— {d}</div>)}
                    </div>
                    <div className="editorial-rule pt-4 text-xs flex flex-col gap-1.5">
                      <div className="text-[#8E919B] font-medium">Limitations</div>
                      {explanation.limitations.map((d, i) => <div key={i} className="text-[#8E919B]">— {d}</div>)}
                    </div>
                  </>
                ) : (
                  <p className="text-[#8E919B] text-xs">Execute a scenario or simulation to generate grounded commentary with zero invented numbers.</p>
                )}
              </div>
            </div>
          )}

          {/* METHODOLOGY */}
          {view === 'methodology' && (
            <article className="max-w-3xl flex flex-col gap-6 leading-relaxed">
              <div>
                <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Research Specification</div>
                <h1 className="font-display text-4xl mt-1">Methodology &amp; Provenance</h1>
              </div>
              <section className="editorial-rule pt-5">
                <h2 className="font-display text-xl text-[#D8B77A] mb-2">Data Provenance</h2>
                <p className="text-sm text-[#F5F1E8]/85">{data.provenance}</p>
              </section>
              <section className="editorial-rule pt-5">
                <h2 className="font-display text-xl text-[#D8B77A] mb-2">Stochastic Engine</h2>
                <p className="text-sm text-[#F5F1E8]/85">Covariance is regularized using Ledoit-Wolf shrinkage with a PSD eigenvalue floor (1e-9). Monte Carlo supports GBM, Student-t (df=5, antithetic variates), and GARCH(1,1) MLE with variance-targeting fallback.</p>
              </section>
              <section className="editorial-rule pt-5">
                <h2 className="font-display text-xl text-[#D8B77A] mb-2">Systemic Contagion</h2>
                <p className="text-sm text-[#F5F1E8]/85">First-order factor shocks propagate via geometric damping across a row-normalized dependency graph. Solid gold edges represent documented economic transmission channels; dashed edges represent statistical correlations and do not imply causation.</p>
              </section>
              <section className="editorial-rule pt-5">
                <h2 className="font-display text-xl text-[#FF657C] mb-2">Honest Limitations</h2>
                <p className="text-sm text-[#8E919B]">Included datasets are offline synthetic calibrated series rather than live exchange feeds. Linear betas may understate non-linear convexity and liquidity freezes. Stress tests illustrate conditional vulnerability, not forecasts.</p>
              </section>
            </article>
          )}
        </main>
      )}

      {/* Desktop Floating Spatial Command Dock */}
      <nav
        aria-label="Spatial command dock"
        className="hidden md:flex fixed bottom-4 left-1/2 -translate-x-1/2 z-40 spatial-panel rounded-full px-2 py-1.5 items-center gap-0.5 max-w-[96vw] overflow-x-auto"
      >
        {DOCK_ITEMS.map(({ id, label, short, icon: Icon }) => {
          const active = view === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              title={label}
              aria-label={label}
              className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-full text-[11px] font-medium transition ${
                active
                  ? 'bg-[#D8B77A]/18 text-[#D8B77A] border border-[#D8B77A]/45'
                  : 'text-[#8E919B] hover:text-[#F5F1E8] border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">{short}</span>
            </button>
          )
        })}
      </nav>

      {/* Mobile Native 5-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0A0A0E]/95 backdrop-blur-xl border-t border-white/10 px-2 pt-1.5 pb-safe grid grid-cols-5 gap-1"
      >
        {([
          { id: 'overview', label: 'Overview', icon: Compass },
          { id: 'universe', label: 'Universe', icon: Globe },
          { id: 'scenario', label: 'Scenario', icon: ShieldAlert },
          { id: 'optimizer', label: 'Portfolio', icon: Cpu },
        ] as { id: ViewId; label: string; icon: typeof Activity }[]).map(({ id, label, icon: Icon }) => {
          const active = view === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => { setView(id); setMoreOpen(false) }}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium transition ${
                active ? 'text-[#D8B77A]' : 'text-[#8E919B]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#D8B77A]' : ''}`} />
              <span>{label}</span>
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium transition ${
            ['futures', 'timemachine', 'backtest', 'analyst', 'methodology'].includes(view) ? 'text-[#D8B77A]' : 'text-[#8E919B]'
          }`}
        >
          <MoreHorizontal className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Navigation Bottom Sheet */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex items-end">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMoreOpen(false)}
            className="backdrop-enter absolute inset-0 bg-black/65"
          />
          <div className="sheet-enter relative w-full rounded-t-3xl border-t border-white/15 bg-[#101014] px-5 pt-4 pb-safe flex flex-col gap-2">
            <div className="flex items-center justify-between pb-2">
              <span className="font-display text-lg text-[#F5F1E8]">Explore Modules</span>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label="Close" className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
                <X className="w-4 h-4" />
              </button>
            </div>
            {DOCK_ITEMS.filter(i => ['futures', 'timemachine', 'backtest', 'analyst', 'methodology'].includes(i.id)).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => { setView(id); setMoreOpen(false) }}
                className={`min-h-[48px] flex items-center gap-3 px-4 rounded-2xl border text-sm font-medium transition ${
                  view === id
                    ? 'border-[#D8B77A]/50 bg-[#D8B77A]/12 text-[#D8B77A]'
                    : 'border-white/8 bg-white/[0.03] text-[#F5F1E8]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mobile Asset Inspector Bottom Sheet */}
      {mobileAssetSheet && selectedAsset && (
        <div className="fixed inset-0 z-50 md:hidden flex items-end">
          <button
            type="button"
            aria-label="Close asset details"
            onClick={() => setMobileAssetSheet(false)}
            className="backdrop-enter absolute inset-0 bg-black/65"
          />
          <div className="sheet-enter relative w-full rounded-t-3xl border-t border-white/15 bg-[#101014] px-5 pt-4 pb-safe flex flex-col gap-3 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[10px] tracking-[0.2em] text-[#D8B77A] uppercase">{selectedAsset.sector}</div>
                <div className="font-display text-2xl text-[#F5F1E8] mt-0.5">{selectedAsset.symbol}</div>
                <div className="text-[#8E919B]">{selectedAsset.name}</div>
              </div>
              <button type="button" onClick={() => setMobileAssetSheet(false)} aria-label="Close" className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 tabular border-t border-white/10 pt-3">
              <div>
                <div className="text-[10px] text-[#8E919B]">Exposure</div>
                <div className="text-base font-semibold">{((weights[selectedAsset.symbol] ?? 0) * 100).toFixed(1)}%</div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E919B]">Shock Impact</div>
                <div className={`text-base font-semibold ${(selectedImpact?.total_pct ?? 0) < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                  {selectedImpact ? pctRaw(selectedImpact.total_pct) : '0.00%'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E919B]">Annual Vol</div>
                <div className="text-sm">{((data.annual_vol[selectedAsset.symbol] ?? 0) * 100).toFixed(1)}%</div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E919B]">Max Drawdown</div>
                <div className="text-sm text-[#FF657C]">{((data.max_drawdown[selectedAsset.symbol] ?? 0) * 100).toFixed(1)}%</div>
              </div>
            </div>
            {scenario && (
              <div className="border-t border-white/10 pt-3 flex flex-col gap-1.5 pb-2">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E919B]">Wave {contagionStep} · {scenario.contagion_timeline[contagionStep]?.label}</span>
                  <span className="tabular text-[#D8B77A]">{pctRaw(scenario.contagion_timeline[contagionStep]?.cumulative_portfolio_pct ?? 0)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={scenario.contagion_timeline.length - 1}
                  value={contagionStep}
                  onChange={e => setContagionStep(Number(e.target.value))}
                  className="w-full accent-[#D8B77A]"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
