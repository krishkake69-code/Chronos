import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookmarkPlus,
  BookOpen,
  Bot,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  Database,
  Globe,
  HelpCircle,
  LogOut,
  MoreHorizontal,
  Printer,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  Sunrise,
  TrendingUp,
  User,
  X,
} from 'lucide-react'
import { api, setCsrfToken } from './api'
import { SCENARIO_CATALOG, computePortfolioAnalytics, computeRegimeAndBetas, computeScenarioLocally } from './quant'
import { AuthModal, LegalModal, type AuthMode } from './components/AuthModal'
import { PreMarketDeskModal, type PreMarketTab } from './components/PreMarketDeskModal'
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
import { WorkspaceModal, type WorkspaceTab } from './components/WorkspaceModal'
import type {
  AnalystExplainResponse,
  AnalystParseResponse,
  AuthStatusResponse,
  BacktestResponse,
  DatasetSummary,
  FactorShock,
  GlobalCuesResponse,
  HoldingInput,
  OptimizationResponse,
  SavedPortfolio,
  SavedScenario,
  ScenarioCatalogItem,
  ScenarioResponse,
  SimulationResponse,
  UserPreferences,
  UserProfile,
  WorkspaceResponse,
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

  // Public quantitative state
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
  const [txBps] = useState(10)

  const [bt, setBt] = useState<BacktestResponse | null>(null)
  const [prompt, setPrompt] = useState('Oil rises 40%, INR depreciates 10%, and interest rates rise 150 basis points.')
  const [parsed, setParsed] = useState<AnalystParseResponse | null>(null)
  const [explanation, setExplanation] = useState<AnalystExplainResponse | null>(null)

  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [replayIdx, setReplayIdx] = useState(375)

  // Authentication & Personal Workspace state
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse>({
    configured: false,
    email_delivery_configured: false,
    provider: 'google',
    authenticated: false,
    user: null,
    csrf_token: null,
  })
  const [workspace, setWorkspace] = useState<WorkspaceResponse | null>(null)
  const [activePortfolioId, setActivePortfolioId] = useState<string | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [authError, setAuthError] = useState<string | null>(null)
  const [resetToken, setResetToken] = useState<string | null>(null)
  const [linkToken, setLinkToken] = useState<string | null>(null)
  const [linkEmail, setLinkEmail] = useState<string | null>(null)
  const [legalTab, setLegalTab] = useState<'privacy' | 'terms' | null>(null)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [workspaceModalTab, setWorkspaceModalTab] = useState<WorkspaceTab | null>(null)
  const [walkthroughStep, setWalkthroughStep] = useState<number>(0)
  const [universeMode, setUniverseMode] = useState<'market' | 'my'>('market')
  const [dataStatusOpen, setDataStatusOpen] = useState(false)
  const [refreshingData, setRefreshingData] = useState(false)
  const [globalCues, setGlobalCues] = useState<GlobalCuesResponse | null>(null)
  const [preMarketOpen, setPreMarketOpen] = useState(false)
  const [preMarketTab, setPreMarketTab] = useState<PreMarketTab>('brief')
  const walkthroughRef = useRef(false)

  const showNotice = (text: string) => {
    setNotice(text)
    window.setTimeout(() => setNotice(cur => (cur === text ? null : cur)), 3200)
  }

  // Play intro once per fresh document load (StrictMode-safe; no storage flags)
  useEffect(() => {
    if (introTimerRef.current !== null) return
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const durationMs = reduced ? 350 : 1650
    introTimerRef.current = window.setTimeout(() => setIntroMinDone(true), durationMs)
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
      introExitRef.current = window.setTimeout(() => setIntroMounted(false), 450)
    }
  }, [introMinDone, data, introMounted, introExiting])

  const loadWorkspace = async (switchToMy = false) => {
    const ws = await api.getWorkspace()
    setWorkspace(ws)
    if (ws.preferences) {
      setSimModel(ws.preferences.default_model)
      setSimHorizon(ws.preferences.default_horizon)
    }
    const active = ws.portfolios.find(p => p.is_active) ?? ws.portfolios[0]
    if (active) {
      setActivePortfolioId(active.id)
      setWeights(active.weights)
      setSim(null)
      setOpt(null)
      const sc = await api.runScenario({ scenario_id: 'combined_macro', weights: active.weights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)
      if (switchToMy) setUniverseMode('my')
    } else {
      setActivePortfolioId(null)
      setSim(null)
      setOpt(null)
    }
  }

  const loadInitialData = async () => {
    setError(null)
    try {
      const [d, p, c, auth] = await Promise.all([
        api.dataSummary(),
        api.defaultPortfolio(),
        api.scenarioCatalog(),
        api.authStatus(),
      ])
      setData(d)
      setWeights(p.weights)
      setCatalog(c)
      setAuthStatus(auth)

      const sc = await api.runScenario({ scenario_id: 'combined_macro', weights: p.weights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)

      // Fetch real overnight global cues non-blockingly
      void api.globalCues().then(cues => { if (cues) setGlobalCues(cues) }).catch(() => undefined)

      if (auth.authenticated) {
        await loadWorkspace().catch(() => undefined)
      }
    } catch (e) {
      setError(String(e))
    }
  }

  useEffect(() => {
    if (initStartedRef.current) return
    initStartedRef.current = true
    const params = new URLSearchParams(window.location.search)
    const errParam = params.get('auth_error')
    const okParam = params.get('auth')
    const vTok = params.get('verify_token')
    const rTok = params.get('reset_token')
    const lTok = params.get('link_token')
    const lEmail = params.get('link_email')

    if (vTok) {
      window.history.replaceState({}, '', window.location.pathname)
      void api.verifyEmail(vTok)
        .then(() => showNotice('Email verified successfully.'))
        .catch(e => setError(e instanceof Error ? e.message : 'Verification failed.'))
    } else if (rTok) {
      setResetToken(rTok)
      setAuthMode('reset')
      setAuthModalOpen(true)
      window.history.replaceState({}, '', window.location.pathname)
    } else if (lTok) {
      setLinkToken(lTok)
      setLinkEmail(lEmail)
      setAuthMode('link')
      setAuthModalOpen(true)
      window.history.replaceState({}, '', window.location.pathname)
    } else if (errParam) {
      setAuthError(errParam)
      setAuthMode('login')
      setAuthModalOpen(true)
      window.history.replaceState({}, '', window.location.pathname)
    } else if (okParam === 'success') {
      showNotice('Signed in to your personal workspace.')
      window.history.replaceState({}, '', window.location.pathname)
    }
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
    setBusy('Running validation…')
    setError(null)
    try {
      setBt(await api.backtest({ train_days: 252, rebalance_days: 21, transaction_cost_bps: txBps }))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  // Authenticated workspace mutations
  const activePortfolio = workspace?.portfolios.find(p => p.id === activePortfolioId) ?? null
  const activePortfolioWeights = activePortfolio?.weights ?? weights
  const hasUsablePortfolio = !authStatus.authenticated || Boolean(activePortfolio)
  const activeAnalytics = data && hasUsablePortfolio
    ? computePortfolioAnalytics(
        data,
        activePortfolioWeights,
        activePortfolio?.holdings ?? [],
        activePortfolio?.base_currency ?? 'INR'
      )
    : null

  const fmtMoney = (v: number, signed = false) => {
    const sym = (activeAnalytics?.baseCurrency ?? 'INR') === 'USD' ? '$' : '₹'
    const abs = Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })
    if (signed) return `${v < 0 ? '-' : '+'}${sym}${abs}`
    return `${sym}${abs}`
  }

  // Zero-click: rank all 7 macro scenarios silently against the active portfolio
  const rankedScenarios = useMemo(() => {
    if (!data || !hasUsablePortfolio) return []
    return SCENARIO_CATALOG
      .map(cat => computeScenarioLocally(data, cat.shocks, activePortfolioWeights, cat.id, cat.name, cat.description))
      .sort((a, b) => a.portfolio_total_pct - b.portfolio_total_pct)
  }, [data, activePortfolioWeights, hasUsablePortfolio])

  const biggestVulnerability = rankedScenarios[0] ?? null

  const regimeAnalysis = useMemo(() => {
    if (!data || !hasUsablePortfolio) return null
    return computeRegimeAndBetas(data, activePortfolioWeights)
  }, [data, activePortfolioWeights, hasUsablePortfolio])

  const handleLoadOvernightShock = (shocks: FactorShock) => {
    setCustomShock(shocks)
    void runScenario('custom', shocks)
    setView('universe')
    showNotice('Overnight global cues loaded into 3D Universe.')
  }

  const handleApplyDeskWeights = async (nextWeights: Record<string, number>, label: string) => {
    if (authStatus.authenticated) {
      await handleCreatePortfolio({
        name: label.slice(0, 80),
        base_currency: activePortfolio?.base_currency ?? 'INR',
        weights: nextWeights,
        source: 'user',
      })
    } else {
      setWeights(nextWeights)
      setSim(null)
      setOpt(null)
      const sc = await api.runScenario({ scenario_id: scenario?.scenario_id ?? 'combined_macro', weights: nextWeights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)
      showNotice(`Applied ${label}.`)
    }
  }

  // Zero-click: detect sector concentration (> 40%)
  const concentrationAlert = useMemo(() => {
    if (!data || !hasUsablePortfolio) return null
    const sectorTotals: Record<string, number> = {}
    for (const a of data.assets) {
      const w = activePortfolioWeights[a.symbol] ?? 0
      if (w > 0) sectorTotals[a.sector] = (sectorTotals[a.sector] ?? 0) + w
    }
    const entries = Object.entries(sectorTotals).sort((a, b) => b[1] - a[1])
    if (!entries.length || entries[0][1] < 0.40) return null
    return { sector: entries[0][0], pct: entries[0][1] * 100 }
  }, [data, activePortfolioWeights, hasUsablePortfolio])

  // Real historical milestones computed from actual loaded NIFTY50 prices
  const historicalMarkers = useMemo(() => {
    if (!data || !data.dates.length) return null
    const nifty = data.prices.NIFTY50 ?? data.prices[data.symbols[0]] ?? []
    if (nifty.length < 30) return null
    let peakIdx = 0, runPeak = nifty[0], runPeakIdx = 0, ddIdx = 0, maxDd = 0
    for (let i = 0; i < nifty.length; i++) {
      if (nifty[i] > nifty[peakIdx]) peakIdx = i
      if (nifty[i] > runPeak) { runPeak = nifty[i]; runPeakIdx = i }
      const dd = (nifty[i] - runPeak) / runPeak
      if (dd < maxDd) { maxDd = dd; ddIdx = i }
    }
    let volIdx = 20, maxVol = -1
    for (let i = 20; i < nifty.length; i++) {
      let sum = 0
      const rs: number[] = []
      for (let k = i - 19; k <= i; k++) {
        const r = Math.log(nifty[k] / Math.max(1e-9, nifty[k - 1]))
        rs.push(r); sum += r
      }
      const mean = sum / 20
      const v = rs.reduce((s, r) => s + (r - mean) ** 2, 0) / 19
      if (v > maxVol) { maxVol = v; volIdx = i }
    }
    return {
      peakIdx,
      ddIdx,
      ddPct: maxDd * 100,
      volIdx,
      runPeakIdx,
      latestIdx: data.dates.length - 1,
    }
  }, [data])

  // Clamp replayIdx when real market data loads (prevents pointing past array length)
  useEffect(() => {
    if (data && data.trading_days > 0) {
      setReplayIdx(cur => (cur >= data.trading_days ? data.trading_days - 1 : cur))
    }
  }, [data])

  // Zero-click auto-run when opening analytical tabs so users never hit blank states
  useEffect(() => {
    if (!data || busy || !hasUsablePortfolio) return
    if (view === 'futures' && !sim) void runSim()
    else if (view === 'optimizer' && !opt) void runOpt()
    else if (view === 'backtest' && !bt) void runBacktest()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, data, hasUsablePortfolio, sim, opt, bt])

  const handleApplyOptimizedPortfolio = async () => {
    if (!comparedProfile) return
    if (authStatus.authenticated) {
      try {
        await handleCreatePortfolio({
          name: `${comparedProfile.name} (Optimized)`.slice(0, 80),
          base_currency: activePortfolio?.base_currency ?? 'INR',
          weights: comparedProfile.weights,
          source: 'user',
        })
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to save optimized portfolio.')
      }
    } else {
      setWeights(comparedProfile.weights)
      setSim(null)
      setOpt(null)
      const sc = await api.runScenario({ scenario_id: scenario?.scenario_id ?? 'combined_macro', weights: comparedProfile.weights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)
      showNotice(`Applied ${comparedProfile.name} weights.`)
    }
  }

  const handlePrintRiskReport = () => {
    if (!data) return
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const portfolioLabel = activePortfolio?.name ?? (authStatus.authenticated ? 'Personal Workspace' : 'Sample Workspace')
    const mvRow = activeAnalytics?.marketValue != null
      ? `<tr><td>Estimated Market Value</td><td>${esc(fmtMoney(activeAnalytics.marketValue))}</td></tr>`
      : `<tr><td>Portfolio Basis</td><td>Weight-only allocation (no cash balance assumed)</td></tr>`
    const simRows = sim
      ? `<tr><td>Expected Annual Return (${esc(sim.model.toUpperCase())})</td><td>${esc(pct(sim.expected_return_annual))}</td></tr>
         <tr><td>VaR (95%)</td><td>${(sim.var_95 * 100).toFixed(1)}%${activeAnalytics?.marketValue != null ? ` (${esc(fmtMoney(-sim.var_95 * activeAnalytics.marketValue, true))})` : ''}</td></tr>
         <tr><td>CVaR (95%)</td><td>${(sim.cvar_95 * 100).toFixed(1)}%${activeAnalytics?.marketValue != null ? ` (${esc(fmtMoney(-sim.cvar_95 * activeAnalytics.marketValue, true))})` : ''}</td></tr>`
      : ''
    const vulnRows = rankedScenarios.slice(0, 5)
      .map(s => `<tr><td>${esc(s.name)}</td><td>${esc(pctRaw(s.portfolio_total_pct))}${activeAnalytics?.marketValue != null ? ` (${esc(fmtMoney((s.portfolio_total_pct / 100) * activeAnalytics.marketValue, true))})` : ''}</td></tr>`)
      .join('')
    const topHoldings = data.assets
      .map(a => ({ symbol: a.symbol, sector: a.sector, w: activePortfolioWeights[a.symbol] ?? 0 }))
      .filter(h => h.w > 0.005)
      .sort((a, b) => b.w - a.w)
      .map(h => `<tr><td>${esc(h.symbol)}</td><td>${esc(h.sector)}</td><td>${(h.w * 100).toFixed(1)}%</td></tr>`)
      .join('')

    const html = `<!doctype html><html><head><title>CHRONOS Risk Report — ${esc(portfolioLabel)}</title>
      <style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:760px;margin:32px auto;color:#111;padding:0 20px;line-height:1.5}
      h1{font-size:24px;margin:0}h2{font-size:13px;text-transform:uppercase;letter-spacing:.12em;color:#666;margin-top:28px;border-bottom:1px solid #ddd;padding-bottom:6px}
      table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}td,th{text-align:left;padding:7px 8px;border-bottom:1px solid #eee}
      .meta{font-size:12px;color:#555;margin-top:4px}.note{font-size:11px;color:#666;margin-top:28px;border-top:1px solid #ddd;padding-top:10px}</style></head>
      <body><h1>CHRONOS — Portfolio Risk Summary</h1>
      <div class="meta"><strong>${esc(portfolioLabel)}</strong> · Data: ${esc(data.data_status || 'Latest Available Close')} (${esc(data.provider || 'Yahoo Finance Chart v8')}, ${esc(data.start_date)} to ${esc(data.end_date)})</div>
      <h2>Key Metrics</h2><table>${mvRow}
      <tr><td>Annualized Volatility</td><td>${activeAnalytics ? (activeAnalytics.annualVol * 100).toFixed(1) + '%' : '—'}</td></tr>
      <tr><td>Historical Max Drawdown</td><td>${activeAnalytics ? (activeAnalytics.maxDrawdown * 100).toFixed(1) + '%' : '—'}</td></tr>
      ${simRows}</table>
      <h2>Top Macro Vulnerabilities (Hypothetical)</h2><table><tr><th>Scenario</th><th>Impact</th></tr>${vulnRows}</table>
      <h2>Holdings Breakdown</h2><table><tr><th>Symbol</th><th>Sector</th><th>Weight</th></tr>${topHoldings}</table>
      <div class="note">Educational research output. Historical prices are daily EOD adjusted/close observations (not real-time). Stress scenarios and contagion paths are hypothetical models and not forecasts or investment advice.</div>
      </body></html>`

    const win = window.open('', '_blank', 'width=840,height=760')
    if (!win) { showNotice('Allow pop-ups to print the risk report.'); return }
    win.document.open()
    win.document.write(html)
    win.document.close()
    win.focus()
    win.print()
  }

  const handleCreatePortfolio = async (payload: {
    name: string
    base_currency?: 'INR' | 'USD'
    clone_sample?: boolean
    weights?: Record<string, number>
    holdings?: HoldingInput[]
    source?: 'user' | 'sample_import'
  }) => {
    const created = await api.createPortfolio({ ...payload, set_active: true })
    setActivePortfolioId(created.id)
    setWeights(created.weights)
    setSim(null)
    setOpt(null)
    await loadWorkspace(true)
    showNotice(`Created portfolio "${created.name}".`)
  }

  const handleSelectPortfolio = async (p: SavedPortfolio) => {
    setActivePortfolioId(p.id)
    setWeights(p.weights)
    setSim(null)
    setOpt(null)
    setUniverseMode('my')
    await api.updatePortfolio(p.id, { is_active: true })
    const sc = await api.runScenario({ scenario_id: scenario?.scenario_id ?? 'combined_macro', weights: p.weights })
    setScenario(sc)
    setContagionStep(sc.contagion_timeline.length - 1)
    await loadWorkspace()
    showNotice(`Loaded "${p.name}".`)
  }

  const handleToggleWatchlist = async (symbol: string, isWatched: boolean) => {
    if (isWatched) await api.removeWatchlist(symbol)
    else await api.addWatchlist(symbol)
    await loadWorkspace()
  }

  const handleRefreshMarketData = async () => {
    if (!authStatus.authenticated) {
      setAuthMode('login'); setAuthModalOpen(true); return
    }
    setRefreshingData(true)
    try {
      await api.refreshMarketData()
      const fresh = await api.dataSummary()
      setData(fresh)
      setSim(null)
      setOpt(null)
      const sc = await api.runScenario({ scenario_id: scenario?.scenario_id ?? 'combined_macro', weights })
      setScenario(sc)
      showNotice(`Market data refreshed (${fresh.end_date}).`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Market data refresh failed.')
    } finally {
      setRefreshingData(false)
    }
  }

  const handleDuplicatePortfolio = async (id: string) => {
    const dup = await api.duplicatePortfolio(id)
    setActivePortfolioId(dup.id)
    await loadWorkspace()
    showNotice(`Duplicated "${dup.name}".`)
  }

  const handleDeletePortfolio = async (id: string) => {
    await api.deletePortfolio(id)
    if (activePortfolioId === id) {
      const def = await api.defaultPortfolio()
      setActivePortfolioId(null)
      setWeights(def.weights)
    }
    await loadWorkspace()
    showNotice('Portfolio deleted.')
  }

  const handleSaveCurrentScenario = async () => {
    if (!authStatus.authenticated) {
      setAuthModalOpen(true)
      return
    }
    if (!scenario) return
    await api.saveScenario({
      name: scenario.name,
      scenario_id: scenario.scenario_id,
      shocks: scenario.shocks,
      last_result: { portfolio_total_pct: scenario.portfolio_total_pct },
    })
    await loadWorkspace()
    showNotice(`Saved "${scenario.name}" to your workspace.`)
  }

  const handleSaveCurrentSimulation = async () => {
    if (!authStatus.authenticated) {
      setAuthModalOpen(true)
      return
    }
    if (!sim) return
    await api.saveSimulation({
      model: sim.model,
      n_paths: sim.n_paths,
      horizon_days: sim.horizon_days,
      seed: sim.seed,
      portfolio_name: activePortfolio?.name || 'Sample Workspace',
      summary: { var_95: sim.var_95, cvar_95: sim.cvar_95, sharpe_ratio: sim.sharpe_ratio },
    })
    await loadWorkspace()
    showNotice('Simulation saved to history.')
  }

  const handleLoadSavedScenario = (sc: SavedScenario) => {
    setCustomShock(sc.shocks)
    void runScenario(sc.scenario_id, sc.shocks)
    setView('scenario')
  }

  const handleDeleteSavedScenario = async (id: string) => {
    await api.deleteScenario(id)
    await loadWorkspace()
  }

  const handleUpdatePreferences = async (prefs: Partial<Pick<UserPreferences, 'default_model' | 'default_horizon'>>) => {
    await api.updatePreferences(prefs)
    if (prefs.default_model) setSimModel(prefs.default_model)
    if (prefs.default_horizon) setSimHorizon(prefs.default_horizon)
    await loadWorkspace()
  }

  const handleExport = async () => {
    const payload = await api.exportAccount()
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'chronos-workspace-export.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleLogout = async () => {
    await api.logout()
    setCsrfToken(null)
    setAuthStatus(prev => ({ ...prev, authenticated: false, user: null, csrf_token: null }))
    setWorkspace(null)
    setActivePortfolioId(null)
    setWorkspaceModalTab(null)
    setProfileMenuOpen(false)
    const def = await api.defaultPortfolio()
    setWeights(def.weights)
    showNotice('Signed out. Exploring Sample Workspace.')
  }

  const handleAuthenticated = async (user: UserProfile, csrfToken: string) => {
    setCsrfToken(csrfToken)
    setAuthStatus(prev => ({ ...prev, authenticated: true, user, csrf_token: csrfToken }))
    setAuthModalOpen(false)
    setAuthError(null)
    setLinkToken(null)
    await loadWorkspace().catch(() => undefined)
    showNotice(`Welcome, ${user.name.split(' ')[0]}.`)
  }

  const handleUpdateOnboarding = async (payload: { completed?: boolean; skipped?: boolean }) => {
    if (!authStatus.authenticated) return
    const res = await api.updateOnboarding(payload)
    setAuthStatus(prev => ({ ...prev, user: res.user }))
  }

  // Optional isolated guided walkthrough (uses sample data; never deletes or modifies personal portfolios)
  const startGuidedWalkthrough = async () => {
    walkthroughRef.current = false
    setWalkthroughStep(1)
    setView('universe')
    const def = await api.defaultPortfolio()
    const sc = await api.runScenario({ scenario_id: 'combined_macro', weights: def.weights })
    if (walkthroughRef.current) return
    setScenario(sc)
    setContagionStep(0)
    for (let s = 1; s < sc.contagion_timeline.length; s++) {
      await new Promise(r => setTimeout(r, 380))
      if (walkthroughRef.current) return
      setContagionStep(s)
    }
    setWalkthroughStep(2)
    setView('futures')
    const sRes = await api.simulate({ weights: def.weights, n_paths: 10000, horizon_days: 252, model: 'student_t', seed: 42, use_ledoit_wolf: true })
    if (walkthroughRef.current) return
    setSim(sRes)
    setWalkthroughStep(3)
    setView('optimizer')
    const oRes = await api.optimize({ min_weight: 0, max_weight: 0.35, transaction_cost_bps: 10, current_weights: def.weights })
    if (walkthroughRef.current) return
    setOpt(oRes)
    setWalkthroughStep(4)
    if (authStatus.authenticated) {
      await handleUpdateOnboarding({ completed: true }).catch(() => undefined)
    }
    // Restore user's active portfolio safely
    const active = workspace?.portfolios.find(p => p.is_active)
    if (active) setWeights(active.weights)
  }

  const handleUpdatePortfolio = async (id: string, payload: { name?: string; base_currency?: 'INR' | 'USD'; weights?: Record<string, number>; holdings?: HoldingInput[] }) => {
    const updated = await api.updatePortfolio(id, payload)
    if (activePortfolioId === id && (payload.weights || payload.holdings)) {
      setWeights(updated.weights)
      setSim(null)
      setOpt(null)
      const sc = await api.runScenario({ scenario_id: scenario?.scenario_id ?? 'combined_macro', weights: updated.weights })
      setScenario(sc)
      setContagionStep(sc.contagion_timeline.length - 1)
    }
    await loadWorkspace()
  }

  const handleUpdateProfile = async (name: string) => {
    const res = await api.updateProfile(name)
    setAuthStatus(prev => ({ ...prev, user: res.user }))
  }

  const handleChangePassword = async (currentPassword: string | undefined, newPassword: string, confirmPassword: string) => {
    const res = await api.changePassword({ current_password: currentPassword, new_password: newPassword, confirm_password: confirmPassword })
    setCsrfToken(res.csrf_token)
    setAuthStatus(prev => ({ ...prev, user: res.user, csrf_token: res.csrf_token }))
  }

  const handleSaveCurrentOptimization = async () => {
    if (!authStatus.authenticated) { setAuthMode('login'); setAuthModalOpen(true); return }
    if (!opt) return
    const best = opt.portfolios.find(p => p.id === compareOptId) ?? opt.portfolios[0]
    await api.saveOptimization({
      portfolio_name: activePortfolio?.name || 'Sample Workspace',
      constraints: opt.constraints,
      summary: { strategy: best?.name, sharpe: best?.sharpe_ratio, cvar_95: best?.cvar_95_annual },
    })
    await loadWorkspace()
    showNotice('Optimization snapshot saved.')
  }

  const handleDeleteAccount = async (currentPassword?: string, confirmText?: string) => {
    await api.deleteAccount({ current_password: currentPassword, confirm_text: confirmText })
    setCsrfToken(null)
    setAuthStatus(prev => ({ ...prev, authenticated: false, user: null, csrf_token: null }))
    setWorkspace(null)
    setActivePortfolioId(null)
    setWorkspaceModalTab(null)
    const def = await api.defaultPortfolio()
    setWeights(def.weights)
    showNotice('Account and all saved data permanently deleted.')
  }

  const selectedAsset = data?.assets.find(a => a.symbol === selectedSymbol) ?? null
  const selectedImpact = scenario?.asset_impacts.find(a => a.symbol === selectedSymbol) ?? null
  const currentProfile = opt?.portfolios.find(p => p.id === 'current')
  const comparedProfile = opt?.portfolios.find(p => p.id === compareOptId) ?? opt?.portfolios.find(p => p.id === 'cvar_min')
  const isSpatial = view === 'overview' || view === 'universe'
  const firstName = authStatus.user?.name?.split(' ')[0] || ''

  const introOverlay = introMounted ? (
    <div
      className={`intro-overlay fixed inset-0 z-[90] flex flex-col items-center justify-center bg-[#050507] ${introExiting ? 'intro-exiting' : ''}`}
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
    return <div className="h-[100dvh] bg-[#050507] text-[#F5F1E8]">{introOverlay}</div>
  }

  return (
    <div className="universe-grain h-[100dvh] flex flex-col overflow-hidden bg-[#050507] text-[#F5F1E8]">
      {introOverlay}

      {/* Commercial Top Header (strict flex row — NEVER overlaps content or mobile filters) */}
      <header className="shrink-0 pt-safe z-30 border-b border-white/8 bg-[#050507]/95 backdrop-blur-md">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 h-14">
          <button type="button" onClick={() => setView('overview')} className="flex items-center gap-2.5 text-left min-w-0">
            <span className="w-2 h-2 rounded-full bg-[#D8B77A] shrink-0" />
            <span className="font-display text-base tracking-[0.22em] text-[#F5F1E8] shrink-0">CHRONOS</span>
            <span className="hidden md:inline text-[11px] text-[#8E919B] border-l border-white/15 pl-2.5 truncate">
              {authStatus.authenticated ? (activePortfolio?.name || 'Personal Workspace') : 'Sample Workspace'}
            </span>
          </button>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <button
              type="button"
              onClick={() => { setPreMarketTab('brief'); setPreMarketOpen(true) }}
              aria-label="Open Pre-Market Risk Brief"
              className="min-h-[36px] px-2.5 sm:px-3 rounded-full border border-[#D8B77A]/35 bg-[#D8B77A]/10 text-[#D8B77A] text-[11px] font-medium inline-flex items-center gap-1.5 hover:bg-[#D8B77A]/18 transition"
            >
              <Sunrise className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Pre-Market</span>
            </button>
            <div className="relative hidden md:block">
              <button
                type="button"
                onClick={() => setDataStatusOpen(o => !o)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border bg-[#101014] text-[10.5px] transition ${
                  data.is_synthetic
                    ? 'border-[#FBBF24]/35 text-[#FBBF24]'
                    : data.is_stale
                      ? 'border-[#FBBF24]/35 text-[#FBBF24]'
                      : 'border-[#42D6A4]/35 text-[#68E3B9]'
                }`}
              >
                <Database className="w-3 h-3" />
                <span>{data.data_status || (data.is_synthetic ? 'Sample Workspace' : 'Latest Available Close')}</span>
              </button>
              {dataStatusOpen && (
                <div className="absolute right-0 mt-2 w-72 spatial-panel rounded-2xl p-3.5 z-50 text-[11px] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#F5F1E8]">{data.data_status || 'Market Data Status'}</span>
                    <button type="button" onClick={() => setDataStatusOpen(false)} aria-label="Close status"><X className="w-3.5 h-3.5 text-[#8E919B]" /></button>
                  </div>
                  <div className="text-[#8E919B] space-y-1">
                    <div>Provider: <span className="text-[#E2E3E8]">{data.provider || 'Yahoo Finance Chart v8'}</span></div>
                    <div>Observation: <span className="text-[#E2E3E8] tabular">{data.latest_observation_date || data.end_date}</span></div>
                    <div>Coverage: <span className="text-[#E2E3E8] tabular">{data.trading_days} days ({data.start_date} – {data.end_date})</span></div>
                  </div>
                  {data.warnings && data.warnings.length > 0 && (
                    <div className="text-[10px] text-[#FBBF24]/90 border-t border-white/8 pt-2 space-y-0.5">
                      {data.warnings.slice(0, 2).map((w, i) => <div key={i}>• {w}</div>)}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={refreshingData}
                    onClick={() => void handleRefreshMarketData()}
                    className="w-full min-h-[32px] rounded-full border border-[#D8B77A]/45 text-[#D8B77A] inline-flex items-center justify-center gap-1.5 font-medium"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingData ? 'animate-spin' : ''}`} />
                    {refreshingData ? 'Refreshing…' : 'Refresh Market Data'}
                  </button>
                </div>
              )}
            </div>
            {busy && <span className="hidden sm:inline text-[#D8B77A] text-[11px] animate-pulse">{busy}</span>}
            {notice && <span className="hidden sm:inline text-[#42D6A4] text-[11px]">{notice}</span>}
            {error && <span className="hidden sm:inline text-[#FF657C] text-[11px] truncate max-w-[160px]">{error}</span>}

            {authStatus.authenticated && authStatus.user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen(o => !o)}
                  aria-label="Open account menu"
                  className="min-h-[40px] inline-flex items-center gap-2 pl-1.5 pr-3 rounded-full border border-white/15 bg-[#101014] hover:border-[#D8B77A]/60 transition"
                >
                  {authStatus.user.picture ? (
                    <img src={authStatus.user.picture} alt="" className="w-6 h-6 rounded-full object-cover" />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-[#D8B77A]/20 text-[#D8B77A] flex items-center justify-center text-[11px] font-semibold">
                      {firstName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="hidden sm:inline text-xs font-medium text-[#F5F1E8] max-w-[110px] truncate">{firstName}</span>
                </button>
                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-52 spatial-panel rounded-2xl p-1.5 z-50 text-xs flex flex-col gap-0.5">
                    <div className="px-3 py-2 border-b border-white/8 mb-1">
                      <div className="font-medium text-[#F5F1E8] truncate">{authStatus.user.name}</div>
                      <div className="text-[10.5px] text-[#8E919B] truncate">{authStatus.user.email}</div>
                    </div>
                    <button type="button" onClick={() => { setProfileMenuOpen(false); setWorkspaceModalTab('workspace') }} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/6 text-left">
                      <User className="w-3.5 h-3.5 text-[#D8B77A]" /> My Workspace
                    </button>
                    <button type="button" onClick={() => { setProfileMenuOpen(false); setWorkspaceModalTab('settings') }} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/6 text-left">
                      <Settings className="w-3.5 h-3.5 text-[#8E919B]" /> Account Settings
                    </button>
                    <button type="button" onClick={() => { setProfileMenuOpen(false); setWorkspaceModalTab('security') }} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/6 text-left">
                      <Shield className="w-3.5 h-3.5 text-[#8E919B]" /> Security
                    </button>
                    <button type="button" onClick={() => { setProfileMenuOpen(false); setWorkspaceModalTab('preferences') }} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/6 text-left">
                      <Compass className="w-3.5 h-3.5 text-[#8E919B]" /> Preferences
                    </button>
                    <button type="button" onClick={() => { setProfileMenuOpen(false); void startGuidedWalkthrough() }} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/6 text-left">
                      <HelpCircle className="w-3.5 h-3.5 text-[#8E919B]" /> Guided Walkthrough
                    </button>
                    <button type="button" onClick={() => { setProfileMenuOpen(false); setWorkspaceModalTab('help') }} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/6 text-left text-[#8E919B]">
                      Help &amp; Disclosures
                    </button>
                    <button type="button" onClick={() => void handleLogout()} className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[#FF657C]/10 text-[#FF657C] text-left mt-0.5">
                      <LogOut className="w-3.5 h-3.5" /> Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setAuthError(null); setAuthMode('register'); setAuthModalOpen(true) }}
                  className="hidden sm:inline-flex min-h-[40px] items-center px-3.5 rounded-full border border-white/15 bg-white/[0.03] text-[#F5F1E8] text-xs font-medium hover:border-[#D8B77A]/50 transition"
                >
                  Create account
                </button>
                <button
                  type="button"
                  onClick={() => { setAuthError(null); setAuthMode('login'); setAuthModalOpen(true) }}
                  className="min-h-[40px] px-4 rounded-full border border-[#D8B77A]/55 bg-[#D8B77A]/12 text-[#D8B77A] font-semibold text-xs hover:bg-[#D8B77A] hover:text-[#050507] transition"
                >
                  Sign in
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Region (owns remaining flex height) */}
      {isSpatial ? (
        <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
          <div className="flex-1 min-h-0 flex flex-col relative">
            {/* Market Universe / My Universe switcher */}
            <div className="shrink-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-6 py-1.5 bg-[#07070A]/85 border-b border-white/6">
              <div className="inline-flex rounded-full border border-white/12 bg-[#0B0B0F] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setUniverseMode('market')}
                  className={`px-3 py-1 rounded-full font-medium transition ${universeMode === 'market' ? 'bg-[#D8B77A] text-[#050507]' : 'text-[#8E919B] hover:text-[#F5F1E8]'}`}
                >
                  Market Universe
                </button>
                <button
                  type="button"
                  onClick={() => setUniverseMode('my')}
                  className={`px-3 py-1 rounded-full font-medium transition ${universeMode === 'my' ? 'bg-[#D8B77A] text-[#050507]' : 'text-[#8E919B] hover:text-[#F5F1E8]'}`}
                >
                  My Universe
                </button>
              </div>
              <div className="flex items-center gap-2 text-[10.5px] text-[#8E919B] truncate">
                <span className="hidden sm:inline truncate">
                  {universeMode === 'my'
                    ? (activePortfolio ? `${activePortfolio.name}${activePortfolio.source === 'sample_import' ? ' (Sample Import)' : ''}` : 'No personal portfolio yet')
                    : `${data.end_date} · ${data.trading_days}d real EOD`}
                </span>
                {authStatus.authenticated && universeMode === 'my' && (
                  <button type="button" onClick={() => setWorkspaceModalTab('workspace')} className="px-2.5 py-1 rounded-full border border-[#D8B77A]/40 text-[#D8B77A] font-medium shrink-0">
                    {activePortfolio ? 'Manage' : 'Create'}
                  </button>
                )}
              </div>
            </div>

            {universeMode === 'my' && !authStatus.authenticated ? (
              <div className="flex-1 min-h-0 flex items-center justify-center p-6 text-center">
                <div className="max-w-md space-y-4 spatial-panel rounded-3xl p-7">
                  <div className="text-[10.5px] tracking-[0.2em] uppercase text-[#D8B77A]">My Universe · Personal Workspace</div>
                  <h2 className="font-display text-3xl text-[#F5F1E8]">Sign in to track your portfolio</h2>
                  <p className="text-xs text-[#8E919B] leading-relaxed">
                    Import a broker CSV, paste holdings in plain English, or pick a 1-click starter profile — saved privately in your isolated workspace.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1 text-xs">
                    <button type="button" onClick={() => { setAuthError(null); setAuthMode('login'); setAuthModalOpen(true) }} className="min-h-[40px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">Sign in</button>
                    <button type="button" onClick={() => { setAuthError(null); setAuthMode('register'); setAuthModalOpen(true) }} className="min-h-[40px] px-4 rounded-full border border-[#D8B77A]/45 text-[#D8B77A] font-medium">Create account</button>
                    <button type="button" onClick={() => setUniverseMode('market')} className="min-h-[40px] px-4 rounded-full border border-white/15 text-[#F5F1E8]">Market Universe</button>
                  </div>
                </div>
              </div>
            ) : universeMode === 'my' && authStatus.authenticated && !activePortfolio ? (
              <div className="flex-1 min-h-0 flex items-center justify-center p-6 text-center">
                <div className="max-w-md space-y-4 spatial-panel rounded-3xl p-7">
                  <div className="text-[10.5px] tracking-[0.2em] uppercase text-[#D8B77A]">My Universe · Clean Workspace</div>
                  <h2 className="font-display text-3xl text-[#F5F1E8]">No personal portfolio yet</h2>
                  <p className="text-xs text-[#8E919B] leading-relaxed">
                    Your personal VaR, CVaR, exposure, and stress impacts remain unavailable until you create or import a portfolio. No fabricated defaults are shown.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1 text-xs">
                    <button type="button" onClick={() => setWorkspaceModalTab('workspace')} className="min-h-[40px] px-4 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">Create Portfolio</button>
                    <button type="button" onClick={() => { void handleCreatePortfolio({ name: 'Sample Import', clone_sample: true, source: 'sample_import' }) }} className="min-h-[40px] px-4 rounded-full border border-[#D8B77A]/45 text-[#D8B77A] font-medium">Import Sample Portfolio</button>
                    <button type="button" onClick={() => setUniverseMode('market')} className="min-h-[40px] px-4 rounded-full border border-white/15 text-[#F5F1E8]">Explore Market Universe</button>
                  </div>
                </div>
              </div>
            ) : (
            <DigitalTwin3D
              fullViewport
              universeMode={universeMode}
              assets={data.assets}
              edges={scenario?.network_edges ?? []}
              weights={universeMode === 'my' && activePortfolio ? activePortfolio.weights : weights}
              scenario={scenario}
              contagionStep={contagionStep}
              selectedSymbol={selectedSymbol}
              onSelect={sym => {
                setSelectedSymbol(sym)
                setInspectorOpen(true)
                if (typeof window !== 'undefined' && window.innerWidth < 768) setMobileAssetSheet(true)
              }}
            />
            )}

            {/* Desktop Editorial Callout / Personalized Greeting */}
            {view === 'overview' && !(universeMode === 'my' && !activePortfolio) && (
              <div className="pointer-events-none hidden lg:block absolute bottom-24 left-7 z-20 max-w-md">
                <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase mb-1.5">
                  {authStatus.authenticated
                    ? (activePortfolio ? `${activePortfolio.name}${activePortfolio.source === 'sample_import' ? ' · Sample Import' : ''}` : `Welcome back, ${firstName}`)
                    : `Explore CHRONOS · ${data.is_synthetic ? 'Sample Workspace' : 'Real Market Data'}`}
                </div>
                <h1 className="font-display text-4xl leading-[1.08] text-[#F5F1E8]">
                  See risk before it spreads.
                </h1>
                {(biggestVulnerability || concentrationAlert || (regimeAnalysis && (regimeAnalysis.regime === 'Elevated' || regimeAnalysis.regime === 'High Stress' || regimeAnalysis.corrShift > 0.12))) && (
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
                    {biggestVulnerability && (
                      <button
                        type="button"
                        onClick={() => { setCustomShock(biggestVulnerability.shocks); void runScenario(biggestVulnerability.scenario_id); setView('scenario') }}
                        className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#FF657C]/35 bg-[#FF657C]/10 text-[#FF99A8] hover:bg-[#FF657C]/18"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Top Risk: {biggestVulnerability.name} ({pctRaw(biggestVulnerability.portfolio_total_pct, 1)})</span>
                      </button>
                    )}
                    {concentrationAlert && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#FBBF24]/35 bg-[#FBBF24]/10 text-[#FBBF24]">
                        {concentrationAlert.pct.toFixed(0)}% in {concentrationAlert.sector}
                      </span>
                    )}
                    {regimeAnalysis && (regimeAnalysis.regime === 'Elevated' || regimeAnalysis.regime === 'High Stress' || regimeAnalysis.corrShift > 0.12) && (
                      <button
                        type="button"
                        onClick={() => { setPreMarketTab('regime'); setPreMarketOpen(true) }}
                        className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#FBBF24]/40 bg-[#FBBF24]/10 text-[#FBBF24]"
                      >
                        {regimeAnalysis.regime} Vol ({regimeAnalysis.volRatio.toFixed(1)}×)
                      </button>
                    )}
                  </div>
                )}
                <div className="mt-4 flex items-center gap-6 tabular">
                  {activeAnalytics?.marketValue != null && (
                    <div>
                      <div className="text-[10px] tracking-widest text-[#8E919B] uppercase">Market Value</div>
                      <div className="text-xl font-semibold text-[#F5F1E8]">{fmtMoney(activeAnalytics.marketValue)}</div>
                    </div>
                  )}
                  <div>
                    <div className="text-[10px] tracking-widest text-[#8E919B] uppercase">Scenario Impact</div>
                    <div className={`text-xl font-semibold ${(scenario?.portfolio_total_pct ?? 0) < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                      {authStatus.authenticated && !activePortfolio ? '—' : (scenario ? pctRaw(scenario.portfolio_total_pct) : '—')}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] tracking-widest text-[#8E919B] uppercase">
                      {sim ? 'CVaR (95%)' : 'Annual Vol'}
                    </div>
                    <div className="text-xl font-semibold text-[#F5F1E8]">
                      {authStatus.authenticated && !activePortfolio
                        ? '—'
                        : sim
                          ? `${(sim.cvar_95 * 100).toFixed(1)}%`
                          : activeAnalytics
                            ? `${(activeAnalytics.annualVol * 100).toFixed(1)}%`
                            : '—'}
                    </div>
                  </div>
                  <div className="pointer-events-auto flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setView('scenario')}
                      className="inline-flex items-center gap-1 text-xs text-[#D8B77A] hover:underline"
                    >
                      Scenario Lab <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintRiskReport}
                      aria-label="Print risk report"
                      className="inline-flex items-center gap-1 text-[11px] text-[#8E919B] hover:text-[#F5F1E8]"
                    >
                      <Printer className="w-3.5 h-3.5" /> Report
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Desktop Collapsible Floating Right Asset Inspector */}
            {inspectorOpen && selectedAsset && (
              <aside className="hidden md:flex absolute top-4 right-6 z-20 w-72 spatial-panel rounded-2xl p-4 flex-col gap-3 text-xs">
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
          </div>

          {/* Mobile Financial Summary Bar (strict flex flow below canvas, above mobile nav — ZERO overlap) */}
          <div className="shrink-0 md:hidden border-t border-white/8 bg-[#09090D] px-4 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[9.5px] tracking-[0.16em] text-[#D8B77A] uppercase truncate">
                {scenario?.name ?? 'Scenario'} · {data.data_status || (data.is_synthetic ? 'Sample' : 'EOD Real')}
              </div>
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
              className="shrink-0 min-h-[40px] px-3.5 rounded-full border border-[#D8B77A]/45 bg-[#D8B77A]/12 text-[#D8B77A] text-xs font-semibold"
            >
              {selectedAsset?.symbol ?? 'Inspect'}
            </button>
          </div>
        </div>
      ) : (
        /* Dedicated scrollable region for module views */
        <main key={view} className="spatial-enter flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 lg:px-10 py-6 md:pb-28">
          <div className="max-w-[1360px] mx-auto flex flex-col gap-8">
            {/* SCENARIO LAB */}
            {view === 'scenario' && (
              <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-8 lg:gap-10">
                <div className="flex flex-col gap-5">
                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <div className="text-[10.5px] tracking-[0.22em] text-[#D8B77A] uppercase">Experiment Control Room</div>
                      <h1 className="font-display text-3xl mt-1">Scenario Lab</h1>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handlePrintRiskReport}
                        className="min-h-[36px] px-3 rounded-full border border-white/15 bg-white/5 text-[11px] inline-flex items-center gap-1.5 text-[#F5F1E8] hover:border-[#D8B77A]/50"
                      >
                        <Printer className="w-3.5 h-3.5 text-[#8E919B]" /> Report
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveCurrentScenario()}
                        className="min-h-[36px] px-3 rounded-full border border-white/15 bg-white/5 text-[11px] inline-flex items-center gap-1.5 text-[#F5F1E8] hover:border-[#D8B77A]/50"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5 text-[#D8B77A]" /> Save
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col divide-y divide-white/8">
                    {catalog.map(c => {
                      const pre = rankedScenarios.find(r => r.scenario_id === c.id)
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => { setCustomShock(c.shocks); void runScenario(c.id) }}
                          className={`text-left py-3 transition flex items-start justify-between gap-3 ${scenario?.scenario_id === c.id ? 'text-[#D8B77A]' : 'text-[#F5F1E8]/80 hover:text-[#F5F1E8]'}`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium">{c.name}</div>
                            <div className="text-[11px] text-[#8E919B] mt-0.5">{c.description}</div>
                          </div>
                          {pre && (
                            <span className={`shrink-0 tabular text-xs font-semibold ${pre.portfolio_total_pct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                              {pctRaw(pre.portfolio_total_pct, 1)}
                            </span>
                          )}
                        </button>
                      )
                    })}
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
                      onClick={() => void runScenario('custom', customShock)}
                      className="min-h-[44px] mt-2 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold hover:brightness-110"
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
                        <div className={`font-display text-5xl ${scenario.portfolio_total_pct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                          {pctRaw(scenario.portfolio_total_pct)}
                        </div>
                        {activeAnalytics?.marketValue != null && (
                          <div className={`text-sm font-semibold mt-0.5 ${scenario.portfolio_total_pct < 0 ? 'text-[#FF8799]' : 'text-[#68E3B9]'}`}>
                            {fmtMoney((scenario.portfolio_total_pct / 100) * activeAnalytics.marketValue, true)} est.
                          </div>
                        )}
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
                    <select value={simModel} onChange={e => setSimModel(e.target.value as 'gbm' | 'student_t' | 'garch')} className="min-h-[38px] rounded-full border border-white/12 bg-[#101014] px-3">
                      <option value="student_t">Student-t (df=5)</option>
                      <option value="gbm">GBM</option>
                      <option value="garch">GARCH(1,1)</option>
                    </select>
                    <select value={simPaths} onChange={e => setSimPaths(Number(e.target.value))} className="min-h-[38px] rounded-full border border-white/12 bg-[#101014] px-3">
                      <option value={2000}>2,000 paths</option>
                      <option value={5000}>5,000 paths</option>
                      <option value={10000}>10,000 paths</option>
                    </select>
                    <select value={simHorizon} onChange={e => setSimHorizon(Number(e.target.value))} className="min-h-[38px] rounded-full border border-white/12 bg-[#101014] px-3">
                      <option value={63}>63d</option>
                      <option value={126}>126d</option>
                      <option value={252}>252d</option>
                    </select>
                    <button type="button" onClick={() => void runSim()} className="min-h-[38px] px-4 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                      Simulate
                    </button>
                    {sim && (
                      <button type="button" onClick={() => void handleSaveCurrentSimulation()} className="min-h-[38px] px-3 rounded-full border border-white/15 bg-white/5 inline-flex items-center gap-1.5">
                        <BookmarkPlus className="w-3.5 h-3.5 text-[#D8B77A]" /> Save Run
                      </button>
                    )}
                  </div>
                </div>

                {sim ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-6 tabular pb-4 border-b border-white/10">
                      {[
                        ['Expected Return', pct(sim.expected_return_annual), 'text-[#42D6A4]', activeAnalytics?.marketValue != null ? fmtMoney(sim.expected_return_annual * activeAnalytics.marketValue, true) : null],
                        ['Volatility', `${(sim.volatility_annual * 100).toFixed(1)}%`, 'text-[#F5F1E8]', null],
                        ['Sharpe', sim.sharpe_ratio.toFixed(2), 'text-[#D8B77A]', null],
                        ['VaR 95%', `${(sim.var_95 * 100).toFixed(1)}%`, 'text-[#F5F1E8]', activeAnalytics?.marketValue != null ? fmtMoney(-sim.var_95 * activeAnalytics.marketValue, true) : null],
                        ['CVaR 95%', `${(sim.cvar_95 * 100).toFixed(1)}%`, 'text-[#FF657C]', activeAnalytics?.marketValue != null ? fmtMoney(-sim.cvar_95 * activeAnalytics.marketValue, true) : null],
                        ['CVaR 99%', `${(sim.cvar_99 * 100).toFixed(1)}%`, 'text-[#FF657C]', activeAnalytics?.marketValue != null ? fmtMoney(-sim.cvar_99 * activeAnalytics.marketValue, true) : null],
                      ].map(([k, v, cls, sub]) => (
                        <div key={k as string}>
                          <div className="text-[10.5px] text-[#8E919B] uppercase tracking-wider">{k}</div>
                          <div className={`font-display text-3xl mt-1 ${cls}`}>{v}</div>
                          {sub && <div className="text-[11px] text-[#8E919B] mt-0.5">{sub}</div>}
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
                    <button type="button" onClick={() => void runOpt()} className="min-h-[38px] px-4 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                      Optimize
                    </button>
                    {opt && (
                      <button type="button" onClick={() => void handleSaveCurrentOptimization()} className="min-h-[38px] px-3 rounded-full border border-white/15 bg-white/5 inline-flex items-center gap-1.5">
                        <BookmarkPlus className="w-3.5 h-3.5 text-[#D8B77A]" /> Save Snapshot
                      </button>
                    )}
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
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <span className="text-xs tracking-[0.18em] text-[#D8B77A] uppercase">Current vs Optimized</span>
                          <div className="flex items-center gap-2">
                            <select value={compareOptId} onChange={e => setCompareOptId(e.target.value)} className="rounded-full border border-white/12 bg-[#101014] px-3 py-1 text-xs">
                              {opt.portfolios.filter(p => p.id !== 'current').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                            {comparedProfile && (
                              <button
                                type="button"
                                onClick={() => void handleApplyOptimizedPortfolio()}
                                className="min-h-[32px] px-3 rounded-full bg-[#D8B77A] text-[#050507] text-[11px] font-semibold"
                              >
                                {authStatus.authenticated ? 'Apply as Portfolio' : 'Apply Weights'}
                              </button>
                            )}
                          </div>
                        </div>
                        {currentProfile && comparedProfile && (
                          <>
                            <AllocationBarChart symbols={opt.symbols} current={currentProfile.weights} optimized={comparedProfile.weights} />
                            <div className="mt-4 pt-3 border-t border-white/8 space-y-1.5 text-[11px] tabular">
                              <div className="text-[10px] tracking-[0.18em] uppercase text-[#8E919B] mb-1">Rebalance Actions (vs Current)</div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                {opt.symbols
                                  .map(s => ({ symbol: s, diff: (comparedProfile.weights[s] ?? 0) - (currentProfile.weights[s] ?? 0) }))
                                  .filter(x => Math.abs(x.diff) >= 0.015)
                                  .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
                                  .slice(0, 6)
                                  .map(x => (
                                    <div key={x.symbol} className="flex items-center justify-between rounded-lg border border-white/8 bg-[#101014] px-2.5 py-1.5">
                                      <span className="font-medium text-[#F5F1E8]">{x.diff > 0 ? 'Add' : 'Trim'} {x.symbol}</span>
                                      <span className={x.diff > 0 ? 'text-[#42D6A4]' : 'text-[#FF657C]'}>
                                        {x.diff > 0 ? '+' : ''}{(x.diff * 100).toFixed(1)}%
                                        {activeAnalytics?.marketValue != null ? ` (${fmtMoney(x.diff * activeAnalytics.marketValue, true)})` : ''}
                                      </span>
                                    </div>
                                  ))}
                              </div>
                            </div>
                          </>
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
                    {historicalMarkers ? (
                      <>
                        <button type="button" onClick={() => setReplayIdx(historicalMarkers.peakIdx)} className="min-h-[36px] px-3 rounded-full border border-[#42D6A4]/40 text-[#42D6A4]">NIFTY Peak · {data.dates[historicalMarkers.peakIdx]}</button>
                        <button type="button" onClick={() => setReplayIdx(historicalMarkers.ddIdx)} className="min-h-[36px] px-3 rounded-full border border-[#FF657C]/40 text-[#FF657C]">Max Drawdown ({historicalMarkers.ddPct.toFixed(1)}%) · {data.dates[historicalMarkers.ddIdx]}</button>
                        <button type="button" onClick={() => setReplayIdx(historicalMarkers.volIdx)} className="min-h-[36px] px-3 rounded-full border border-[#D8B77A]/40 text-[#D8B77A]">Peak Volatility · {data.dates[historicalMarkers.volIdx]}</button>
                        <button type="button" onClick={() => setReplayIdx(historicalMarkers.latestIdx)} className="min-h-[36px] px-3 rounded-full border border-white/20 text-[#F5F1E8]">Latest · {data.dates[historicalMarkers.latestIdx]}</button>
                      </>
                    ) : null}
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
                  <button type="button" onClick={() => void runBacktest()} className="min-h-[38px] px-4 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold">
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
                    <button type="button" onClick={async () => setParsed(await api.parsePrompt(prompt))} className="min-h-[40px] px-4 rounded-full border border-[#D8B77A]/50 text-[#D8B77A] text-xs font-semibold">
                      Parse Parameters
                    </button>
                    {parsed && (
                      <button type="button" onClick={() => { setCustomShock(parsed.parsed_shocks); void runScenario('custom', parsed.parsed_shocks) }} className="min-h-[40px] px-4 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold">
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
                  <p className="text-sm text-[#8E919B]">Included datasets are offline synthetic calibrated series rather than live exchange feeds. Linear betas may understate non-linear convexity and liquidity freezes. CHRONOS is a research and educational platform, not regulated investment advice.</p>
                </section>
                <footer className="editorial-rule pt-5 flex gap-4 text-xs text-[#8E919B]">
                  <button type="button" onClick={() => setLegalTab('privacy')} className="hover:text-[#D8B77A]">Privacy Policy</button>
                  <button type="button" onClick={() => setLegalTab('terms')} className="hover:text-[#D8B77A]">Terms of Use</button>
                </footer>
              </article>
            )}
          </div>
        </main>
      )}

      {/* Mobile Native 5-Tab Bottom Navigation Bar (normal flex row — NEVER overlaps content) */}
      <nav
        aria-label="Mobile navigation"
        className="shrink-0 md:hidden bg-[#0A0A0E] border-t border-white/10 px-2 pt-1.5 pb-safe grid grid-cols-5 gap-1 z-30"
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

      {/* Desktop Floating Spatial Command Dock */}
      <nav
        aria-label="Spatial command dock"
        className="hidden md:flex fixed bottom-4 left-1/2 -translate-x-1/2 z-30 spatial-panel rounded-full px-2 py-1.5 items-center gap-0.5 max-w-[96vw] overflow-x-auto"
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

      {/* Mobile More Navigation Bottom Sheet */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex items-end">
          <button type="button" aria-label="Close menu" onClick={() => setMoreOpen(false)} className="backdrop-enter absolute inset-0 bg-black/65" />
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
                  view === id ? 'border-[#D8B77A]/50 bg-[#D8B77A]/12 text-[#D8B77A]' : 'border-white/8 bg-white/[0.03] text-[#F5F1E8]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
            <div className="flex justify-center gap-5 pt-3 pb-1 text-[11px] text-[#8E919B]">
              <button type="button" onClick={() => { setMoreOpen(false); setLegalTab('privacy') }}>Privacy</button>
              <button type="button" onClick={() => { setMoreOpen(false); setLegalTab('terms') }}>Terms</button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Asset Inspector Bottom Sheet */}
      {mobileAssetSheet && selectedAsset && (
        <div className="fixed inset-0 z-50 md:hidden flex items-end">
          <button type="button" aria-label="Close asset details" onClick={() => setMobileAssetSheet(false)} className="backdrop-enter absolute inset-0 bg-black/65" />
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

      {/* Optional Guided Walkthrough Banner (only when started by user or onboarding) */}
      {walkthroughStep > 0 && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 spatial-panel rounded-full px-4 py-1.5 flex items-center gap-3 text-[11px] max-w-[92vw]">
          <span className="text-[#D8B77A] font-medium truncate">
            {walkthroughStep === 1 && 'Walkthrough 1/3 · Sample contagion shock propagating across sectors'}
            {walkthroughStep === 2 && 'Walkthrough 2/3 · 10,000 correlated Student-t future paths'}
            {walkthroughStep === 3 && 'Walkthrough 3/3 · Portfolio optimization risk/return trade-offs'}
            {walkthroughStep === 4 && 'Walkthrough complete · Your personal data was untouched'}
          </span>
          <button
            type="button"
            onClick={() => { walkthroughRef.current = true; setWalkthroughStep(0) }}
            aria-label="Close walkthrough banner"
            className="text-[#8E919B] hover:text-[#F5F1E8]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* First-Time Authenticated User Onboarding Overlay */}
      {authStatus.authenticated && authStatus.user && !authStatus.user.onboarding_completed && !authStatus.user.onboarding_skipped && !introMounted && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Welcome onboarding">
          <div className="backdrop-enter fixed inset-0 bg-black/75 backdrop-blur-sm" />
          <div className="spatial-enter relative w-full max-w-lg rounded-3xl border border-[#D8B77A]/30 bg-[#0B0B0F] p-7 sm:p-8 shadow-2xl space-y-5">
            <div>
              <div className="text-[10.5px] tracking-[0.22em] uppercase text-[#D8B77A]">Private Workspace Ready</div>
              <h2 className="font-display text-3xl text-[#F5F1E8] mt-1.5">Welcome, {firstName}</h2>
              <p className="text-xs text-[#8E919B] mt-2 leading-relaxed">
                Your workspace is completely isolated and starts empty. Choose how you would like to begin:
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => { void startGuidedWalkthrough() }}
                className="min-h-[84px] rounded-2xl border border-white/12 bg-[#101014] p-4 text-left hover:border-[#D8B77A]/55 transition"
              >
                <div className="text-sm font-semibold text-[#F5F1E8]">Explore walkthrough</div>
                <div className="text-[11px] text-[#8E919B] mt-1">Tour sample contagion, Monte Carlo &amp; optimization.</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleUpdateOnboarding({ completed: true }).catch(() => undefined)
                  setWorkspaceModalTab('workspace')
                }}
                className="min-h-[84px] rounded-2xl border border-[#D8B77A]/45 bg-[#D8B77A]/10 p-4 text-left hover:bg-[#D8B77A]/18 transition"
              >
                <div className="text-sm font-semibold text-[#D8B77A]">Create my first portfolio</div>
                <div className="text-[11px] text-[#E8DCC4]/80 mt-1">Start custom or optionally import the sample portfolio.</div>
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleUpdateOnboarding({ skipped: true }).catch(() => undefined)}
                className="text-xs text-[#8E919B] hover:text-[#F5F1E8]"
              >
                Skip for now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auth & Legal Modals */}
      <AuthModal
        open={authModalOpen}
        mode={authMode}
        authStatus={authStatus}
        authError={authError}
        resetToken={resetToken}
        linkToken={linkToken}
        linkEmail={linkEmail}
        onChangeMode={m => { setAuthMode(m); setAuthError(null) }}
        onAuthenticated={handleAuthenticated}
        onClose={() => setAuthModalOpen(false)}
        onOpenLegal={tab => setLegalTab(tab)}
      />
      <LegalModal tab={legalTab} onClose={() => setLegalTab(null)} onChangeTab={tab => setLegalTab(tab)} />

      {/* Pre-Market Risk Intelligence & Pre-Trade Decision Desk */}
      <PreMarketDeskModal
        open={preMarketOpen}
        initialTab={preMarketTab}
        data={data}
        cues={globalCues}
        weights={activePortfolioWeights}
        marketValue={activeAnalytics?.marketValue ?? null}
        baseCurrency={activeAnalytics?.baseCurrency ?? 'INR'}
        portfolioLabel={activePortfolio?.name ?? (authStatus.authenticated ? 'Personal Workspace' : 'Sample Workspace')}
        hasUsablePortfolio={hasUsablePortfolio}
        onClose={() => setPreMarketOpen(false)}
        onLoadShockToUniverse={handleLoadOvernightShock}
        onApplyWeights={handleApplyDeskWeights}
      />

      {/* Personal Workspace Modal */}
      {authStatus.authenticated && authStatus.user && workspaceModalTab && (
        <WorkspaceModal
          open
          initialTab={workspaceModalTab}
          user={authStatus.user}
          assets={data.assets}
          data={data}
          workspace={workspace}
          activePortfolioId={activePortfolioId}
          emailDeliveryConfigured={authStatus.email_delivery_configured}
          onClose={() => setWorkspaceModalTab(null)}
          onSelectPortfolio={p => void handleSelectPortfolio(p)}
          onCreatePortfolio={handleCreatePortfolio}
          onUpdatePortfolio={handleUpdatePortfolio}
          onDuplicatePortfolio={handleDuplicatePortfolio}
          onDeletePortfolio={handleDeletePortfolio}
          onToggleWatchlist={handleToggleWatchlist}
          onLoadScenario={handleLoadSavedScenario}
          onDeleteScenario={handleDeleteSavedScenario}
          onUpdateProfile={handleUpdateProfile}
          onResendVerification={() => api.resendVerification()}
          onChangePassword={handleChangePassword}
          onUpdatePreferences={handleUpdatePreferences}
          onStartWalkthrough={() => void startGuidedWalkthrough()}
          onExport={handleExport}
          onLogout={handleLogout}
          onDeleteAccount={handleDeleteAccount}
        />
      )}
    </div>
  )
}
