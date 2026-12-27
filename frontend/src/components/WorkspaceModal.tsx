import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, Compass, Copy, Download, LogOut, Plus, Search, Shield, Sparkles, Star, Trash2, Upload, X } from 'lucide-react'
import { STARTER_TEMPLATES, parseBrokerCsv, parsePlainEnglishPortfolio } from '../intake'
import type {
  AssetMeta,
  DatasetSummary,
  HoldingInput,
  SavedPortfolio,
  SavedScenario,
  UserPreferences,
  UserProfile,
  WorkspaceResponse,
} from '../types'

export type WorkspaceTab = 'workspace' | 'settings' | 'security' | 'preferences' | 'help'

interface WorkspaceModalProps {
  open: boolean
  initialTab: WorkspaceTab
  user: UserProfile
  assets: AssetMeta[]
  data: DatasetSummary
  workspace: WorkspaceResponse | null
  activePortfolioId: string | null
  emailDeliveryConfigured: boolean
  onClose: () => void
  onSelectPortfolio: (p: SavedPortfolio) => void
  onCreatePortfolio: (payload: {
    name: string
    base_currency?: 'INR' | 'USD'
    clone_sample?: boolean
    weights?: Record<string, number>
    holdings?: HoldingInput[]
    source?: 'user' | 'sample_import'
  }) => Promise<void>
  onUpdatePortfolio: (id: string, payload: {
    name?: string
    base_currency?: 'INR' | 'USD'
    weights?: Record<string, number>
    holdings?: HoldingInput[]
  }) => Promise<void>
  onDuplicatePortfolio: (id: string) => Promise<void>
  onDeletePortfolio: (id: string) => Promise<void>
  onToggleWatchlist: (symbol: string, isWatched: boolean) => Promise<void>
  onLoadScenario: (sc: SavedScenario) => void
  onDeleteScenario: (id: string) => Promise<void>
  onUpdateProfile: (name: string) => Promise<void>
  onResendVerification: () => Promise<{ email_sent: boolean; email_delivery_configured: boolean; already_verified?: boolean }>
  onChangePassword: (currentPassword: string | undefined, newPassword: string, confirmPassword: string) => Promise<void>
  onUpdatePreferences: (prefs: Partial<Pick<UserPreferences, 'default_model' | 'default_horizon'>>) => Promise<void>
  onStartWalkthrough: () => void
  onExport: () => Promise<void>
  onLogout: () => Promise<void>
  onDeleteAccount: (currentPassword?: string, confirmText?: string) => Promise<void>
}

export function WorkspaceModal(props: WorkspaceModalProps) {
  const { open, user, assets, data, workspace, activePortfolioId, onClose } = props
  const [tab, setTab] = useState<WorkspaceTab>(props.initialTab)

  // Real Portfolio Builder state
  const [builderOpen, setBuilderOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pName, setPName] = useState('')
  const [baseCcy, setBaseCcy] = useState<'INR' | 'USD'>('INR')
  const [holdingMode, setHoldingMode] = useState<'weight' | 'quantity'>('weight')
  const [assetQuery, setAssetQuery] = useState('')
  const [draftHoldings, setDraftHoldings] = useState<HoldingInput[]>([])
  const [pasteInput, setPasteInput] = useState('')
  const [intakeNote, setIntakeNote] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Account & Security state
  const [displayName, setDisplayName] = useState(user.name)
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [deletePw, setDeletePw] = useState('')
  const [deleteText, setDeleteText] = useState('')
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false)
  const [editingNameId, setEditingNameId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const watchedSet = useMemo(() => new Set((workspace?.watchlists ?? []).map(w => w.symbol)), [workspace?.watchlists])
  const fx = data.latest_prices.USDINR || 1
  const assetCurrencies = useMemo(() => Object.fromEntries(assets.map(a => [a.symbol, a.currency])), [assets])
  const filteredAssets = useMemo(() => {
    const q = assetQuery.trim().toLowerCase()
    return assets.filter(a => !q || a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.sector.toLowerCase().includes(q))
  }, [assets, assetQuery])

  const liveDraftValuation = useMemo(() => {
    if (holdingMode !== 'quantity') return null
    let totalInr = 0
    for (const h of draftHoldings) {
      const qty = h.quantity ?? 0
      if (qty <= 0) continue
      const meta = assets.find(a => a.symbol === h.symbol)
      const px = data.latest_prices[h.symbol] ?? 0
      totalInr += qty * (meta?.currency === 'USD' ? px * fx : px)
    }
    return totalInr > 0 ? (baseCcy === 'USD' ? totalInr / fx : totalInr) : null
  }, [draftHoldings, holdingMode, assets, data.latest_prices, fx, baseCcy])

  if (!open) return null
  const firstName = user.name.split(' ')[0] || 'Investor'

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true); setMsg(null); setErr(null)
    try {
      await fn()
      if (ok) setMsg(ok)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const openNewBuilder = () => {
    setEditingId(null)
    setPName('')
    setBaseCcy('INR')
    setHoldingMode('weight')
    setDraftHoldings([
      { symbol: 'HDFCBANK', mode: 'weight', weight: 40 },
      { symbol: 'TCS', mode: 'weight', weight: 35 },
      { symbol: 'GOLD', mode: 'weight', weight: 25 },
    ])
    setPasteInput('')
    setIntakeNote(null)
    setBuilderOpen(true)
    setErr(null)
    setMsg(null)
  }

  const handleCsvFile = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : ''
      const res = parseBrokerCsv(text)
      setIntakeNote(res.summary)
      if (res.holdings.length > 0) {
        setHoldingMode(res.mode)
        setDraftHoldings(res.holdings)
        if (!pName.trim()) setPName(file.name.replace(/\.[^.]+$/, '').slice(0, 48) || 'Imported Portfolio')
        setErr(null)
      } else {
        setErr(res.summary)
      }
    }
    reader.readAsText(file)
  }

  const handleParsePaste = () => {
    const res = parsePlainEnglishPortfolio(pasteInput, data.latest_prices, assetCurrencies, fx)
    setIntakeNote(res.summary)
    if (res.holdings.length > 0) {
      setHoldingMode(res.mode)
      setDraftHoldings(res.holdings)
      if (!pName.trim()) setPName('My Portfolio')
      setErr(null)
    } else {
      setErr(res.summary)
    }
  }

  const openEditBuilder = (p: SavedPortfolio) => {
    setEditingId(p.id)
    setPName(p.name)
    setBaseCcy(p.base_currency || 'INR')
    const hasQty = (p.holdings ?? []).some(h => h.mode === 'quantity' && (h.quantity ?? 0) > 0)
    if (hasQty && p.holdings?.length) {
      setHoldingMode('quantity')
      setDraftHoldings(p.holdings.map(h => ({ ...h })))
    } else {
      setHoldingMode('weight')
      const rows = Object.entries(p.weights)
        .filter(([, w]) => w > 0.0005)
        .map(([symbol, w]) => ({ symbol, mode: 'weight' as const, weight: Number((w * 100).toFixed(1)) }))
      setDraftHoldings(rows)
    }
    setBuilderOpen(true)
    setErr(null)
    setMsg(null)
  }

  const addHoldingSymbol = (symbol: string) => {
    if (draftHoldings.some(h => h.symbol === symbol)) return
    setDraftHoldings(prev => [
      ...prev,
      holdingMode === 'quantity'
        ? { symbol, mode: 'quantity', quantity: 10 }
        : { symbol, mode: 'weight', weight: 10 },
    ])
  }

  const submitBuilder = async () => {
    if (!pName.trim()) { setErr('Please enter a portfolio name.'); return }
    const active = draftHoldings.filter(h => (holdingMode === 'quantity' ? (h.quantity ?? 0) > 0 : (h.weight ?? 0) > 0))
    if (!active.length) { setErr('Add at least one holding with a positive value.'); return }

    let weights: Record<string, number> = {}
    const holdings: HoldingInput[] = active.map(h => ({
      symbol: h.symbol,
      mode: holdingMode,
      ...(holdingMode === 'quantity'
        ? { quantity: Number(h.quantity), ...(h.avg_buy_price && h.avg_buy_price > 0 ? { avg_buy_price: Number(h.avg_buy_price) } : {}) }
        : { weight: Number(h.weight) }),
    }))

    if (holdingMode === 'quantity') {
      let tot = 0
      const vals: Record<string, number> = {}
      for (const h of holdings) {
        const meta = assets.find(a => a.symbol === h.symbol)
        const px = data.latest_prices[h.symbol] ?? 0
        const v = (h.quantity ?? 0) * (meta?.currency === 'USD' ? px * fx : px)
        vals[h.symbol] = v
        tot += v
      }
      if (tot <= 0) { setErr('Quantity holdings must have positive market value.'); return }
      weights = Object.fromEntries(assets.map(a => [a.symbol, Number(((vals[a.symbol] ?? 0) / tot).toFixed(6))]))
    } else {
      const tot = holdings.reduce((s, h) => s + (h.weight ?? 0), 0)
      const bySym = Object.fromEntries(holdings.map(h => [h.symbol, (h.weight ?? 0) / tot]))
      weights = Object.fromEntries(assets.map(a => [a.symbol, Number((bySym[a.symbol] ?? 0).toFixed(6))]))
    }

    await run(async () => {
      if (editingId) {
        await props.onUpdatePortfolio(editingId, { name: pName.trim(), base_currency: baseCcy, weights, holdings })
      } else {
        await props.onCreatePortfolio({ name: pName.trim(), base_currency: baseCcy, weights, holdings, source: 'user' })
      }
      setBuilderOpen(false)
      setEditingId(null)
    }, editingId ? 'Portfolio updated.' : 'Portfolio created.')
  }

  const tabs: { id: WorkspaceTab; label: string }[] = [
    { id: 'workspace', label: 'My Portfolios' },
    { id: 'settings', label: 'Account' },
    { id: 'security', label: 'Security' },
    { id: 'preferences', label: 'Preferences' },
    { id: 'help', label: 'Help' },
  ]

  const fmtMoney = (v: number) => `${baseCcy === 'USD' ? '$' : '₹'}${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="My Workspace">
      <button type="button" aria-label="Close workspace" onClick={onClose} className="backdrop-enter absolute inset-0 bg-black/75 backdrop-blur-sm" />
      <div className="sheet-enter relative w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-white/12 bg-[#0B0B0F] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-6 pt-5 pb-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            {user.picture ? (
              <img src={user.picture} alt="" className="w-10 h-10 rounded-full border border-[#D8B77A]/40 object-cover" />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#D8B77A]/18 border border-[#D8B77A]/40 text-[#D8B77A] font-semibold flex items-center justify-center">
                {firstName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="font-display text-xl text-[#F5F1E8] truncate">Welcome, {firstName}</div>
              <div className="text-[11px] text-[#8E919B] truncate">{user.email}</div>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Tabs */}
        <div className="shrink-0 flex gap-1.5 px-5 py-3 border-b border-white/8 overflow-x-auto no-scrollbar text-xs">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setTab(t.id); setMsg(null); setErr(null) }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full font-medium transition ${tab === t.id ? 'bg-[#D8B77A]/18 text-[#D8B77A] border border-[#D8B77A]/40' : 'text-[#8E919B] border border-transparent hover:text-[#F5F1E8]'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-6 text-xs">
          {msg && <div className="rounded-xl border border-[#42D6A4]/35 bg-[#42D6A4]/10 px-3.5 py-2 text-[#68E3B9]">{msg}</div>}
          {err && <div className="rounded-xl border border-[#FF657C]/35 bg-[#FF657C]/10 px-3.5 py-2 text-[#FF8799]">{err}</div>}

          {tab === 'workspace' && (
            <>
              {builderOpen ? (
                <section className="rounded-2xl border border-[#D8B77A]/35 bg-[#101014] p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">
                      {editingId ? 'Edit Portfolio' : 'Create Personal Portfolio'}
                    </h3>
                    <button type="button" onClick={() => setBuilderOpen(false)} className="text-[#8E919B] hover:text-[#F5F1E8]">Cancel</button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="sm:col-span-2 block">
                      <span className="text-[10.5px] text-[#8E919B] uppercase">Portfolio Name</span>
                      <input value={pName} onChange={e => setPName(e.target.value)} placeholder="e.g., Core Indian Equity" className="mt-1 w-full min-h-[38px] rounded-xl border border-white/12 bg-[#07070A] px-3 text-xs text-[#F5F1E8]" />
                    </label>
                    <label className="block">
                      <span className="text-[10.5px] text-[#8E919B] uppercase">Base Currency</span>
                      <select value={baseCcy} onChange={e => setBaseCcy(e.target.value as 'INR' | 'USD')} className="mt-1 w-full min-h-[38px] rounded-xl border border-white/12 bg-[#07070A] px-3 text-xs text-[#F5F1E8]">
                        <option value="INR">INR (₹)</option>
                        <option value="USD">USD ($)</option>
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-full border border-white/12 bg-[#07070A] p-0.5 text-[11px]">
                      <button type="button" onClick={() => { setHoldingMode('weight'); setDraftHoldings(d => d.map(h => ({ symbol: h.symbol, mode: 'weight', weight: h.weight ?? 10 }))) }} className={`px-3 py-1 rounded-full ${holdingMode === 'weight' ? 'bg-[#D8B77A] text-[#050507] font-semibold' : 'text-[#8E919B]'}`}>Allocation Weights %</button>
                      <button type="button" onClick={() => { setHoldingMode('quantity'); setDraftHoldings(d => d.map(h => ({ symbol: h.symbol, mode: 'quantity', quantity: h.quantity ?? 10, avg_buy_price: h.avg_buy_price }))) }} className={`px-3 py-1 rounded-full ${holdingMode === 'quantity' ? 'bg-[#D8B77A] text-[#050507] font-semibold' : 'text-[#8E919B]'}`}>Holding Quantities</button>
                    </div>
                    {holdingMode === 'quantity' && liveDraftValuation != null && (
                      <div className="tabular text-[#42D6A4] font-semibold">Est. Market Value: {fmtMoney(liveDraftValuation)}</div>
                    )}
                    {holdingMode === 'weight' && (
                      <div className="text-[10.5px] text-[#8E919B]">Weight-only portfolios show allocation analytics (no fabricated balances).</div>
                    )}
                  </div>

                  {/* Zero-effort Quick Import: Broker CSV or Plain-English Paste */}
                  <div className="rounded-xl border border-dashed border-[#D8B77A]/35 bg-[#07070A] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10.5px] tracking-[0.14em] uppercase text-[#D8B77A] inline-flex items-center gap-1.5">
                        <Sparkles className="w-3 h-3" /> Quick Import (100% browser-side)
                      </span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".csv,.txt"
                        className="hidden"
                        onChange={e => { handleCsvFile(e.target.files?.[0]); e.target.value = '' }}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-3 py-1 rounded-full border border-[#D8B77A]/45 text-[#D8B77A] text-[10.5px] font-medium inline-flex items-center gap-1.5 hover:bg-[#D8B77A]/12"
                      >
                        <Upload className="w-3 h-3" /> Upload Broker CSV
                      </button>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        value={pasteInput}
                        onChange={e => setPasteInput(e.target.value)}
                        placeholder='Paste: "50 HDFCBANK, 20 TCS, 100 ITC" or "40% Reliance, 40% ICICI, 20% Gold"'
                        className="flex-1 min-w-0 min-h-[34px] rounded-full border border-white/12 bg-[#101014] px-3 text-[11px] text-[#F5F1E8]"
                      />
                      <button
                        type="button"
                        disabled={!pasteInput.trim()}
                        onClick={handleParsePaste}
                        className="shrink-0 min-h-[34px] px-3.5 rounded-full bg-white/10 text-[#F5F1E8] text-[11px] font-medium hover:bg-[#D8B77A] hover:text-[#050507] disabled:opacity-40"
                      >
                        Parse
                      </button>
                    </div>
                    {intakeNote && <div className="text-[10.5px] text-[#68E3B9]">{intakeNote}</div>}
                    <div className="text-[10px] text-[#8E919B]">
                      Supports Zerodha Kite, Groww, Upstox &amp; generic CSVs. Raw files stay inside your browser.
                    </div>
                  </div>

                  {/* Asset search & quick add */}
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#8E919B] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input value={assetQuery} onChange={e => setAssetQuery(e.target.value)} placeholder="Search instruments (HDFCBANK, TCS, GOLD, TMPV…)" className="w-full min-h-[36px] rounded-full border border-white/12 bg-[#07070A] pl-9 pr-3 text-xs text-[#F5F1E8]" />
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {filteredAssets.map(a => {
                        const added = draftHoldings.some(h => h.symbol === a.symbol)
                        return (
                          <button key={a.symbol} type="button" onClick={() => addHoldingSymbol(a.symbol)} disabled={added} className={`px-2.5 py-1 rounded-full border text-[10.5px] ${added ? 'border-[#D8B77A]/40 bg-[#D8B77A]/12 text-[#D8B77A]' : 'border-white/10 text-[#E2E3E8] hover:border-[#D8B77A]/50'}`}>
                            {added ? '✓ ' : '+ '}{a.symbol} <span className="text-[#8E919B]">({data.latest_prices[a.symbol]?.toLocaleString() ?? '—'} {a.currency})</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Active Holdings Table */}
                  <div className="space-y-1.5">
                    {draftHoldings.map(h => {
                      const meta = assets.find(a => a.symbol === h.symbol)
                      const px = data.latest_prices[h.symbol] ?? 0
                      return (
                        <div key={h.symbol} className="grid grid-cols-12 items-center gap-2 rounded-xl border border-white/10 bg-[#07070A] px-3 py-2 tabular">
                          <div className="col-span-4 min-w-0">
                            <div className="font-semibold text-[#F5F1E8] truncate">{h.symbol}</div>
                            <div className="text-[10px] text-[#8E919B] truncate">{px.toLocaleString()} {meta?.currency || 'INR'}</div>
                          </div>
                          {holdingMode === 'weight' ? (
                            <label className="col-span-6 flex items-center gap-1.5 justify-end">
                              <input
                                type="number" min={0} max={1000} step={0.5}
                                value={h.weight ?? 0}
                                onChange={e => setDraftHoldings(prev => prev.map(x => x.symbol === h.symbol ? { ...x, weight: Math.max(0, Number(e.target.value)) } : x))}
                                className="w-20 text-right rounded-lg border border-white/12 bg-[#101014] px-2 py-1 text-[#D8B77A]"
                              />
                              <span className="text-[#8E919B]">%</span>
                            </label>
                          ) : (
                            <div className="col-span-6 flex items-center gap-1.5 justify-end">
                              <input
                                type="number" min={0} step="any" placeholder="Qty"
                                value={h.quantity ?? ''}
                                onChange={e => setDraftHoldings(prev => prev.map(x => x.symbol === h.symbol ? { ...x, quantity: Math.max(0, Number(e.target.value)) } : x))}
                                className="w-16 text-right rounded-lg border border-white/12 bg-[#101014] px-2 py-1 text-[#D8B77A]"
                              />
                              <input
                                type="number" min={0} step="any" placeholder="Avg px"
                                value={h.avg_buy_price ?? ''}
                                onChange={e => setDraftHoldings(prev => prev.map(x => x.symbol === h.symbol ? { ...x, avg_buy_price: e.target.value ? Math.max(0, Number(e.target.value)) : undefined } : x))}
                                className="w-20 text-right rounded-lg border border-white/12 bg-[#101014] px-2 py-1 text-[#E2E3E8]"
                              />
                            </div>
                          )}
                          <div className="col-span-2 flex justify-end">
                            <button type="button" onClick={() => setDraftHoldings(prev => prev.filter(x => x.symbol !== h.symbol))} aria-label={`Remove ${h.symbol}`} className="p-1 text-[#FF657C]/80 hover:text-[#FF657C]"><Trash2 className="w-3.5 h-3.5" /></button>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8">
                    <span className="text-[10.5px] text-[#8E919B]">
                      {holdingMode === 'weight' ? 'Weights auto-normalize to 100%.' : `USD instruments convert via latest USD/INR (${fx.toFixed(2)}).`}
                    </span>
                    <button type="button" disabled={busy} onClick={() => void submitBuilder()} className="min-h-[38px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                      {editingId ? 'Save Changes' : 'Create Portfolio'}
                    </button>
                  </div>
                </section>
              ) : (
                <section>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">My Portfolios</h3>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={busy} onClick={() => void run(() => props.onCreatePortfolio({ name: 'Sample Import', clone_sample: true, source: 'sample_import' }), 'Sample portfolio imported.')} className="min-h-[34px] px-3 rounded-full border border-white/15 text-[#E2E3E8] hover:border-[#D8B77A]/50">
                        Import Sample
                      </button>
                      <button type="button" onClick={openNewBuilder} className="min-h-[34px] px-3.5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold inline-flex items-center gap-1">
                        <Plus className="w-3.5 h-3.5" /> Create Portfolio
                      </button>
                    </div>
                  </div>

                  {!workspace || workspace.portfolios.length === 0 ? (
                    <div className="rounded-2xl border border-white/10 bg-[#101014] p-6 text-center space-y-4">
                      <div className="space-y-1.5">
                        <p className="text-[#E2E3E8] font-medium">Start in one click — no manual typing required.</p>
                        <p className="text-[#8E919B] max-w-md mx-auto">Upload a broker CSV, paste holdings in plain English, or pick a ready-made Indian portfolio template below.</p>
                      </div>
                      <div className="flex flex-wrap justify-center gap-2">
                        <button type="button" onClick={openNewBuilder} className="px-4 py-2 rounded-full bg-[#D8B77A] text-[#050507] font-semibold inline-flex items-center gap-1.5">
                          <Upload className="w-3.5 h-3.5" /> CSV / Paste / Build
                        </button>
                        <button type="button" disabled={busy} onClick={() => void run(() => props.onCreatePortfolio({ name: 'Sample Import', clone_sample: true, source: 'sample_import' }), 'Sample portfolio imported.')} className="px-4 py-2 rounded-full border border-[#D8B77A]/50 text-[#D8B77A] font-semibold">Import Sample Portfolio</button>
                      </div>
                      <div className="border-t border-white/8 pt-4 space-y-2 text-left">
                        <div className="text-[10px] tracking-[0.18em] uppercase text-[#8E919B] text-center">1-Click Starter Archetypes</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {STARTER_TEMPLATES.map(tpl => (
                            <button
                              key={tpl.id}
                              type="button"
                              disabled={busy}
                              onClick={() => void run(() => props.onCreatePortfolio({ name: tpl.name, base_currency: 'INR', weights: tpl.weights, source: 'sample_import' }), `Created "${tpl.name}".`)}
                              className="rounded-xl border border-white/10 bg-[#07070A] p-3 text-left hover:border-[#D8B77A]/50 transition"
                            >
                              <div className="font-medium text-[#F5F1E8]">{tpl.name}</div>
                              <div className="text-[10.5px] text-[#8E919B] mt-0.5">{tpl.subtitle}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {workspace.portfolios.map(p => {
                        const isQty = (p.holdings ?? []).some(h => h.mode === 'quantity' && (h.quantity ?? 0) > 0)
                        return (
                          <div key={p.id} className={`rounded-2xl border p-3.5 space-y-2 ${activePortfolioId === p.id ? 'border-[#D8B77A]/55 bg-[#D8B77A]/8' : 'border-white/10 bg-[#101014]'}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                {editingNameId === p.id ? (
                                  <form onSubmit={e => { e.preventDefault(); if (!draftName.trim()) return; void run(async () => { await props.onUpdatePortfolio(p.id, { name: draftName.trim() }); setEditingNameId(null) }) }} className="flex gap-1.5">
                                    <input value={draftName} onChange={e => setDraftName(e.target.value)} className="rounded-lg border border-white/15 bg-[#050507] px-2 py-1 text-xs text-[#F5F1E8]" autoFocus />
                                    <button type="submit" className="text-[#D8B77A] font-semibold">Save</button>
                                  </form>
                                ) : (
                                  <button type="button" onClick={() => props.onSelectPortfolio(p)} className="text-left">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-semibold text-[#F5F1E8]">{p.name}</span>
                                      <span className="px-2 py-0.5 rounded-full text-[9.5px] border border-white/12 text-[#8E919B]">{isQty ? `Qty · ${p.base_currency || 'INR'}` : 'Weight-only'}</span>
                                      {p.source === 'sample_import' && <span className="px-2 py-0.5 rounded-full text-[9.5px] border border-[#D8B77A]/35 text-[#D8B77A]">Sample Import</span>}
                                    </div>
                                    <div className="text-[10.5px] text-[#8E919B] mt-0.5">{activePortfolioId === p.id ? 'Active in My Universe' : 'Click to activate'}</div>
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button type="button" onClick={() => openEditBuilder(p)} className="px-2.5 py-1 rounded-lg border border-white/10 text-[#D8B77A] hover:border-[#D8B77A]/50">Edit Holdings</button>
                                <button type="button" onClick={() => { setEditingNameId(p.id); setDraftName(p.name) }} className="px-2 py-1 rounded-lg border border-white/10 text-[#8E919B] hover:text-[#F5F1E8]">Rename</button>
                                <button type="button" disabled={busy} onClick={() => void run(() => props.onDuplicatePortfolio(p.id))} aria-label={`Duplicate ${p.name}`} className="p-1.5 rounded-lg border border-white/10 text-[#8E919B] hover:text-[#F5F1E8]"><Copy className="w-3.5 h-3.5" /></button>
                                <button type="button" disabled={busy} onClick={() => void run(() => props.onDeletePortfolio(p.id))} aria-label={`Delete ${p.name}`} className="p-1.5 rounded-lg border border-white/10 text-[#FF657C]/80 hover:text-[#FF657C]"><Trash2 className="w-3.5 h-3.5" /></button>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {workspace && workspace.portfolios.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-[#8E919B] uppercase tracking-wider mr-1">Quick Add Template:</span>
                      {STARTER_TEMPLATES.map(tpl => (
                        <button
                          key={tpl.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void run(() => props.onCreatePortfolio({ name: tpl.name, base_currency: 'INR', weights: tpl.weights, source: 'sample_import' }), `Added "${tpl.name}".`)}
                          className="px-2.5 py-1 rounded-full border border-white/10 bg-[#07070A] text-[10.5px] text-[#C6C9D2] hover:border-[#D8B77A]/50 hover:text-[#D8B77A]"
                        >
                          + {tpl.name}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Watchlist */}
              <section className="border-t border-white/8 pt-4">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2.5">Watchlist</h3>
                <div className="flex flex-wrap gap-1.5">
                  {assets.map(a => {
                    const watched = watchedSet.has(a.symbol)
                    return (
                      <button
                        key={a.symbol}
                        type="button"
                        disabled={busy}
                        onClick={() => void run(() => props.onToggleWatchlist(a.symbol, watched))}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] ${watched ? 'border-[#D8B77A]/55 bg-[#D8B77A]/14 text-[#D8B77A]' : 'border-white/10 text-[#8E919B] hover:text-[#F5F1E8]'}`}
                      >
                        <Star className={`w-3 h-3 ${watched ? 'fill-[#D8B77A]' : ''}`} />
                        {a.symbol}
                      </button>
                    )
                  })}
                </div>
              </section>

              <section className="border-t border-white/8 pt-4">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2.5">Saved Scenarios</h3>
                {!workspace || workspace.saved_scenarios.length === 0 ? (
                  <p className="text-[#8E919B]">No saved scenarios yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {workspace.saved_scenarios.map(sc => (
                      <div key={sc.id} className="rounded-xl border border-white/10 bg-[#101014] px-3.5 py-2 flex items-center justify-between gap-2">
                        <button type="button" onClick={() => { props.onLoadScenario(sc); onClose() }} className="text-left min-w-0">
                          <div className="font-medium text-[#F5F1E8] truncate">{sc.name}</div>
                          <div className="text-[10.5px] text-[#8E919B]">Oil {sc.shocks.oil_pct}% · INR {sc.shocks.inrusd_pct}% · Rates {sc.shocks.rate_bps} bps</div>
                        </button>
                        <button type="button" onClick={() => void run(() => props.onDeleteScenario(sc.id))} aria-label={`Delete ${sc.name}`} className="p-1.5 text-[#FF657C]/80"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="border-t border-white/8 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2">Recent Simulations</h3>
                  {!workspace || workspace.simulation_history.length === 0 ? (
                    <p className="text-[#8E919B]">None saved yet.</p>
                  ) : (
                    <div className="space-y-1.5 tabular">
                      {workspace.simulation_history.slice(0, 5).map(h => (
                        <div key={h.id} className="rounded-lg border border-white/8 bg-[#101014] px-3 py-1.5 flex justify-between">
                          <span>{h.model.toUpperCase()} · {h.n_paths.toLocaleString()}p</span>
                          <span className="text-[#8E919B]">{h.horizon_days}d</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2">Optimization History</h3>
                  {!workspace || workspace.optimization_history.length === 0 ? (
                    <p className="text-[#8E919B]">None saved yet.</p>
                  ) : (
                    <div className="space-y-1.5 tabular">
                      {workspace.optimization_history.slice(0, 5).map(o => (
                        <div key={o.id} className="rounded-lg border border-white/8 bg-[#101014] px-3 py-1.5 flex justify-between">
                          <span>{o.portfolio_name || 'Portfolio'}</span>
                          <span className="text-[#8E919B]">{o.created_at.slice(0, 10)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {tab === 'settings' && (
            <div className="space-y-6">
              <form onSubmit={e => { e.preventDefault(); void run(() => props.onUpdateProfile(displayName), 'Display name updated.') }} className="space-y-2.5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Profile</h3>
                <div className="flex flex-wrap gap-2">
                  <input value={displayName} onChange={e => setDisplayName(e.target.value)} className="min-h-[40px] flex-1 min-w-[180px] rounded-xl border border-white/12 bg-[#101014] px-3 text-sm text-[#F5F1E8]" />
                  <button type="submit" disabled={busy || !displayName.trim()} className="min-h-[40px] px-4 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">Save Name</button>
                </div>
              </form>

              <div className="border-t border-white/8 pt-4 space-y-2">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Email Verification</h3>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[#F5F1E8]">
                    <CheckCircle2 className={`w-4 h-4 ${user.email_verified ? 'text-[#42D6A4]' : 'text-[#FBBF24]'}`} />
                    {user.email} — {user.email_verified ? 'Verified' : 'Not yet verified'}
                  </span>
                  {!user.email_verified && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(async () => {
                        const res = await props.onResendVerification()
                        if (!res.email_delivery_configured) throw new Error('Email delivery (RESEND_API_KEY) is not configured on this server.')
                      }, 'Verification email sent.')}
                      className="px-3 py-1.5 rounded-full border border-white/15 text-[#D8B77A]"
                    >
                      Resend Verification
                    </button>
                  )}
                </div>
              </div>

              <div className="border-t border-white/8 pt-4 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void run(props.onExport, 'Data exported.')} className="min-h-[40px] px-4 rounded-full border border-white/15 bg-white/5 text-[#F5F1E8] inline-flex items-center gap-2 font-medium"><Download className="w-3.5 h-3.5" /> Export Data (JSON)</button>
                <button type="button" disabled={busy} onClick={() => void run(props.onLogout)} className="min-h-[40px] px-4 rounded-full border border-white/15 bg-white/5 text-[#F5F1E8] inline-flex items-center gap-2 font-medium"><LogOut className="w-3.5 h-3.5" /> Sign out</button>
              </div>

              <div className="border-t border-[#FF657C]/25 pt-4 space-y-2.5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#FF657C]">Delete Account</h3>
                <p className="text-[#8E919B]">Permanently removes your profile, portfolios, scenarios, simulations, watchlists, and preferences.</p>
                {!confirmDeleteAccount ? (
                  <button type="button" onClick={() => setConfirmDeleteAccount(true)} className="min-h-[40px] px-4 rounded-full border border-[#FF657C]/45 text-[#FF657C] font-medium">Delete Account &amp; Data</button>
                ) : (
                  <div className="space-y-2.5">
                    {user.has_password ? (
                      <input type="password" value={deletePw} onChange={e => setDeletePw(e.target.value)} placeholder="Enter current password to confirm" className="min-h-[40px] w-full rounded-xl border border-[#FF657C]/35 bg-[#101014] px-3 text-[#F5F1E8]" />
                    ) : (
                      <input type="text" value={deleteText} onChange={e => setDeleteText(e.target.value)} placeholder="Type DELETE to confirm" className="min-h-[40px] w-full rounded-xl border border-[#FF657C]/35 bg-[#101014] px-3 text-[#F5F1E8]" />
                    )}
                    <div className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => void run(() => props.onDeleteAccount(deletePw || undefined, deleteText || undefined))} className="min-h-[40px] px-4 rounded-full bg-[#FF657C] text-[#050507] font-semibold">Confirm Permanent Deletion</button>
                      <button type="button" onClick={() => setConfirmDeleteAccount(false)} className="min-h-[40px] px-4 rounded-full border border-white/15 text-[#F5F1E8]">Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2">Linked Sign-In Methods</h3>
                <div className="flex flex-wrap gap-2">
                  {user.auth_methods.map(m => (
                    <span key={m} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#42D6A4]/35 bg-[#42D6A4]/10 text-[#68E3B9] capitalize">
                      <Shield className="w-3.5 h-3.5" /> {m === 'password' ? 'Email & Password' : m}
                    </span>
                  ))}
                </div>
              </div>
              <form
                onSubmit={e => {
                  e.preventDefault()
                  void run(async () => {
                    await props.onChangePassword(user.has_password ? curPw : undefined, newPw, confirmPw)
                    setCurPw(''); setNewPw(''); setConfirmPw('')
                  }, user.has_password ? 'Password updated. Other sessions signed out.' : 'Password set for your account.')
                }}
                className="border-t border-white/8 pt-4 space-y-3"
              >
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">{user.has_password ? 'Change Password' : 'Set a Password'}</h3>
                {user.has_password && (
                  <input type="password" value={curPw} onChange={e => setCurPw(e.target.value)} placeholder="Current password" required className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#101014] px-3 text-sm text-[#F5F1E8]" />
                )}
                <input type="password" value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="New password (10+ chars, Aa1)" required className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#101014] px-3 text-sm text-[#F5F1E8]" />
                <input type="password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} placeholder="Confirm new password" required className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#101014] px-3 text-sm text-[#F5F1E8]" />
                <button type="submit" disabled={busy} className="min-h-[40px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                  {user.has_password ? 'Update Password' : 'Save Password'}
                </button>
              </form>
            </div>
          )}

          {tab === 'preferences' && workspace && (
            <div className="space-y-4">
              <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Simulation Defaults</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[#8E919B] block mb-1.5">Default Model</span>
                  <select
                    value={workspace.preferences.default_model}
                    onChange={e => void run(() => props.onUpdatePreferences({ default_model: e.target.value as 'gbm' | 'student_t' | 'garch' }), 'Preferences saved.')}
                    className="w-full min-h-[40px] rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]"
                  >
                    <option value="student_t">Student-t (fat tails)</option>
                    <option value="gbm">GBM (Gaussian)</option>
                    <option value="garch">GARCH(1,1)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[#8E919B] block mb-1.5">Default Horizon</span>
                  <select
                    value={workspace.preferences.default_horizon}
                    onChange={e => void run(() => props.onUpdatePreferences({ default_horizon: Number(e.target.value) }), 'Preferences saved.')}
                    className="w-full min-h-[40px] rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]"
                  >
                    <option value={63}>63 days (3M)</option>
                    <option value={126}>126 days (6M)</option>
                    <option value={252}>252 days (1Y)</option>
                    <option value={504}>504 days (2Y)</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {tab === 'help' && (
            <div className="space-y-4 text-[#C6C9D2] leading-relaxed">
              <div className="rounded-2xl border border-[#D8B77A]/25 bg-[#D8B77A]/8 p-4 space-y-2">
                <div className="font-semibold text-[#F5F1E8]">Guided Walkthrough</div>
                <p>Explore the isolated sample simulation walkthrough anytime. It never modifies or deletes your personal portfolios.</p>
                <button type="button" onClick={() => { onClose(); props.onStartWalkthrough() }} className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                  <Compass className="w-3.5 h-3.5" /> Start Guided Walkthrough
                </button>
              </div>
              <p><strong>Real Market Data Disclosure:</strong> Historical prices are sourced from Yahoo Finance Chart v8 (daily adjusted/close, EOD). Not real-time streaming quotes. Stress scenarios and network contagion remain hypothetical models for educational research.</p>
              <p><strong>Account Privacy:</strong> Signing in does not connect to any brokerage or bank account. Only portfolios you create are stored inside your isolated workspace.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
