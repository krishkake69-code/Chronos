import { useMemo, useState } from 'react'
import { Activity, ArrowRight, Globe, Shield, Sunrise, TrendingDown, TrendingUp, X } from 'lucide-react'
import {
  computePreMarketBrief,
  computeRegimeAndBetas,
  simulatePreTradeImpact,
  solveCrisisHedge,
} from '../quant'
import type {
  DatasetSummary,
  FactorShock,
  GlobalCuesResponse,
  HedgeAsset,
} from '../types'

export type PreMarketTab = 'brief' | 'regime' | 'pretrade' | 'hedge'

interface Props {
  open: boolean
  initialTab?: PreMarketTab
  data: DatasetSummary
  cues: GlobalCuesResponse | null
  weights: Record<string, number>
  marketValue: number | null
  baseCurrency: 'INR' | 'USD'
  portfolioLabel: string
  hasUsablePortfolio: boolean
  onClose: () => void
  onLoadShockToUniverse: (shocks: FactorShock) => void
  onApplyWeights: (nextWeights: Record<string, number>, label: string) => Promise<void>
}

export function PreMarketDeskModal({
  open,
  initialTab = 'brief',
  data,
  cues,
  weights,
  marketValue,
  baseCurrency,
  portfolioLabel,
  hasUsablePortfolio,
  onClose,
  onLoadShockToUniverse,
  onApplyWeights,
}: Props) {
  const [tab, setTab] = useState<PreMarketTab>(initialTab)
  const [tradeSym, setTradeSym] = useState<string>('SBIN')
  const [tradeSide, setTradeSide] = useState<'buy' | 'trim'>('buy')
  const [tradeSizePct, setTradeSizePct] = useState<number>(10)
  const [targetLossPct, setTargetLossPct] = useState<number>(-10)
  const [hedgeAsset, setHedgeAsset] = useState<HedgeAsset>('GOLD')
  const [busy, setBusy] = useState(false)

  const fmtMoney = (v: number, signed = false) => {
    const sym = baseCurrency === 'USD' ? '$' : '₹'
    const abs = Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })
    return signed ? `${v < 0 ? '-' : '+'}${sym}${abs}` : `${sym}${abs}`
  }

  const fmtPct = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`

  const brief = useMemo(
    () => (hasUsablePortfolio ? computePreMarketBrief(data, cues, weights, marketValue) : null),
    [data, cues, weights, marketValue, hasUsablePortfolio]
  )
  const regime = useMemo(
    () => (hasUsablePortfolio ? computeRegimeAndBetas(data, weights) : null),
    [data, weights, hasUsablePortfolio]
  )
  const preTrade = useMemo(
    () =>
      hasUsablePortfolio
        ? simulatePreTradeImpact(
            data,
            weights,
            tradeSym,
            (tradeSide === 'buy' ? 1 : -1) * (tradeSizePct / 100),
            marketValue
          )
        : null,
    [data, weights, tradeSym, tradeSide, tradeSizePct, marketValue, hasUsablePortfolio]
  )
  const hedge = useMemo(
    () =>
      hasUsablePortfolio
        ? solveCrisisHedge(data, weights, targetLossPct, hedgeAsset, marketValue)
        : null,
    [data, weights, targetLossPct, hedgeAsset, marketValue, hasUsablePortfolio]
  )

  if (!open) return null

  const tabs: { id: PreMarketTab; label: string; icon: typeof Sunrise }[] = [
    { id: 'brief', label: 'Pre-Market Brief', icon: Sunrise },
    { id: 'regime', label: 'Regime Radar', icon: Activity },
    { id: 'pretrade', label: 'Pre-Trade Check', icon: ArrowRight },
    { id: 'hedge', label: 'Hedge Solver', icon: Shield },
  ]

  const apply = async (nextWeights: Record<string, number>, label: string) => {
    setBusy(true)
    try {
      await onApplyWeights(nextWeights, label)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const regimeColor =
    regime?.regime === 'High Stress'
      ? 'border-[#FF657C]/50 bg-[#FF657C]/12 text-[#FF8799]'
      : regime?.regime === 'Elevated'
        ? 'border-[#FBBF24]/50 bg-[#FBBF24]/12 text-[#FBBF24]'
        : regime?.regime === 'Calm'
          ? 'border-[#42D6A4]/50 bg-[#42D6A4]/12 text-[#68E3B9]'
          : 'border-[#D8B77A]/40 bg-[#D8B77A]/10 text-[#D8B77A]'

  const verdictColor =
    preTrade?.verdict === 'Diversifier' || preTrade?.verdict === 'Risk-Reducing Trim'
      ? 'border-[#42D6A4]/45 bg-[#42D6A4]/12 text-[#68E3B9]'
      : preTrade?.verdict === 'Concentration Risk'
        ? 'border-[#FF657C]/45 bg-[#FF657C]/12 text-[#FF8799]'
        : 'border-white/15 bg-white/5 text-[#C6C9D2]'

  return (
    <div className="fixed inset-0 z-[72] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="Pre-Market Risk Intelligence Desk">
      <button type="button" aria-label="Close Pre-Market Desk" onClick={onClose} className="backdrop-enter absolute inset-0 bg-black/75 backdrop-blur-sm" />
      <div className="sheet-enter relative w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#D8B77A]/25 bg-[#0B0B0F] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-6 pt-5 pb-4 border-b border-white/10">
          <div className="min-w-0">
            <div className="text-[10px] tracking-[0.22em] uppercase text-[#D8B77A]">Before 9:15 AM IST · Decision Desk</div>
            <h2 className="font-display text-2xl text-[#F5F1E8] truncate">Pre-Market Intelligence</h2>
            <div className="text-[11px] text-[#8E919B] truncate">{portfolioLabel}{cues?.fetched_at ? ` · Cues: ${cues.data_status}` : ''}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 flex gap-1.5 px-5 py-3 border-b border-white/8 overflow-x-auto no-scrollbar text-xs">
          {tabs.map(t => {
            const Icon = t.icon
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-medium transition ${tab === t.id ? 'bg-[#D8B77A]/18 text-[#D8B77A] border border-[#D8B77A]/40' : 'text-[#8E919B] border border-transparent hover:text-[#F5F1E8]'}`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            )
          })}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5 text-xs">
          {!hasUsablePortfolio ? (
            <div className="rounded-2xl border border-white/10 bg-[#101014] p-6 text-center space-y-2">
              <p className="text-sm text-[#F5F1E8] font-medium">Create or import a portfolio first</p>
              <p className="text-[#8E919B]">Pre-market exposure, regime shift, pre-trade checks, and hedge sizing run strictly against your real portfolio.</p>
            </div>
          ) : null}

          {/* TAB 1: PRE-MARKET BRIEF */}
          {tab === 'brief' && hasUsablePortfolio && brief && (
            <div className="space-y-5">
              {/* Estimated opening bias & VIX-scaled range */}
              <div className="rounded-2xl border border-white/10 bg-[#101014] p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 max-w-md">
                  <div className="text-[10px] tracking-[0.18em] uppercase text-[#8E919B]">Estimated 1-Session Opening Bias</div>
                  <p className="text-xs text-[#C6C9D2] leading-relaxed">{brief.summary}</p>
                </div>
                <div className="text-right tabular">
                  <div className={`font-display text-4xl ${brief.expectedOpenBiasPct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                    {fmtPct(brief.expectedOpenBiasPct)}
                  </div>
                  {brief.expectedOpenBiasMoney != null && (
                    <div className="text-xs font-semibold text-[#F5F1E8] mt-0.5">{fmtMoney(brief.expectedOpenBiasMoney, true)}</div>
                  )}
                  <div className="text-[10.5px] text-[#8E919B] mt-1">
                    95% range: {fmtPct(brief.openRangeLowPct)} to {fmtPct(brief.openRangeHighPct)}
                  </div>
                </div>
              </div>

              {/* Overnight global cues */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10.5px] tracking-[0.18em] uppercase text-[#D8B77A] inline-flex items-center gap-1.5"><Globe className="w-3 h-3" /> Real Overnight Global Cues</span>
                  {cues?.is_stale && <span className="text-[10px] text-[#FBBF24]">Cached snapshot</span>}
                </div>
                {cues && cues.cues.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular">
                    {cues.cues.map(c => (
                      <div key={c.id} className="rounded-xl border border-white/8 bg-[#101014] p-2.5">
                        <div className="text-[10px] text-[#8E919B]">{c.label}</div>
                        <div className="text-sm font-semibold text-[#F5F1E8] mt-0.5">{c.price.toLocaleString()}</div>
                        <div className={`text-[11px] font-medium ${c.change_pct < 0 ? 'text-[#FF657C]' : c.change_pct > 0 ? 'text-[#42D6A4]' : 'text-[#8E919B]'}`}>
                          {fmtPct(c.change_pct)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[#8E919B]">Global cue feed unavailable right now.</p>
                )}
              </div>

              {/* Top Drags vs Offsets */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 tabular">
                <div className="rounded-xl border border-[#FF657C]/20 bg-[#FF657C]/5 p-3 space-y-1.5">
                  <div className="text-[10px] tracking-[0.16em] uppercase text-[#FF8799] inline-flex items-center gap-1"><TrendingDown className="w-3 h-3" /> Top Opening Drags</div>
                  {brief.topDrags.map(d => (
                    <div key={d.symbol} className="flex justify-between">
                      <span className="font-medium text-[#F5F1E8]">{d.symbol}</span>
                      <span className={d.contribPct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}>{fmtPct(d.contribPct)} contrib</span>
                    </div>
                  ))}
                </div>
                <div className="rounded-xl border border-[#42D6A4]/20 bg-[#42D6A4]/5 p-3 space-y-1.5">
                  <div className="text-[10px] tracking-[0.16em] uppercase text-[#68E3B9] inline-flex items-center gap-1"><TrendingUp className="w-3 h-3" /> Top Hedges / Offsets</div>
                  {brief.topOffsets.map(o => (
                    <div key={o.symbol} className="flex justify-between">
                      <span className="font-medium text-[#F5F1E8]">{o.symbol}</span>
                      <span className={o.contribPct < 0 ? 'text-[#FF657C]' : 'text-[#42D6A4]'}>{fmtPct(o.contribPct)} contrib</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/8">
                <span className="text-[10px] text-[#8E919B] max-w-md">Model-derived estimate from latest overnight EOD/futures closes (VIX scale {brief.vixScale}×). Not a guaranteed NSE opening price.</span>
                <button
                  type="button"
                  onClick={() => { onLoadShockToUniverse(brief.overnightShock); onClose() }}
                  className="min-h-[38px] px-4 rounded-full bg-[#D8B77A] text-[#050507] font-semibold"
                >
                  Load Into 3D Universe
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: REGIME RADAR */}
          {tab === 'regime' && hasUsablePortfolio && regime && (
            <div className="space-y-5 tabular">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#101014] p-4">
                <div>
                  <div className="text-[10px] tracking-[0.18em] uppercase text-[#8E919B]">Current Realized Volatility Regime</div>
                  <div className="text-sm text-[#C6C9D2] mt-1">
                    20-day vol <strong className="text-[#F5F1E8]">{(regime.vol20Annual * 100).toFixed(1)}%</strong> vs 1-year baseline <strong className="text-[#F5F1E8]">{(regime.vol252Annual * 100).toFixed(1)}%</strong> ({regime.volRatio.toFixed(2)}×)
                  </div>
                </div>
                <span className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold ${regimeColor}`}>{regime.regime}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-white/10 bg-[#101014] p-4 space-y-1">
                  <div className="text-[10px] tracking-[0.16em] uppercase text-[#8E919B]">Correlation Breakdown</div>
                  <div className="font-display text-3xl text-[#F5F1E8]">{regime.corr20.toFixed(2)} <span className="text-xs text-[#8E919B] font-sans">vs {regime.corr252.toFixed(2)} (1Y)</span></div>
                  <div className={`text-[11px] ${regime.corrShift > 0.12 ? 'text-[#FF8799]' : 'text-[#8E919B]'}`}>
                    Shift: {regime.corrShift >= 0 ? '+' : ''}{regime.corrShift.toFixed(2)} {regime.corrShift > 0.12 ? '— diversification compressing!' : '— within normal band'}
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#101014] p-4 space-y-1">
                  <div className="text-[10px] tracking-[0.16em] uppercase text-[#8E919B]">Effective Independent Bets</div>
                  <div className="font-display text-3xl text-[#D8B77A]">{regime.effectiveBets252.toFixed(1)} <span className="text-xs text-[#8E919B] font-sans">of {regime.heldCount} holdings</span></div>
                  <div className="text-[11px] text-[#8E919B]">20-day effective bets: {regime.effectiveBets20.toFixed(1)} (Euler risk HHI)</div>
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#101014] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] tracking-[0.18em] uppercase text-[#D8B77A]">Empirical OLS Factor Betas (252d Real Returns)</span>
                  <span className="text-[10.5px] text-[#8E919B]">R² = {(regime.r2 * 100).toFixed(1)}%</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    ['NIFTY 50 Beta', regime.betas.nifty],
                    ['Brent Crude Beta', regime.betas.brent],
                    ['USD/INR Beta', regime.betas.usdinr],
                    ['Gold Beta', regime.betas.gold],
                  ].map(([k, v]) => (
                    <div key={k as string} className="rounded-lg border border-white/8 bg-[#07070A] p-2.5">
                      <div className="text-[10px] text-[#8E919B]">{k}</div>
                      <div className={`text-lg font-semibold mt-0.5 ${(v as number) < 0 ? 'text-[#FF8799]' : 'text-[#68E3B9]'}`}>
                        {(v as number) >= 0 ? '+' : ''}{(v as number).toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-[#8E919B]">Multivariate linear regression on historical daily log returns. Correlations measure co-movement, not causation.</p>
              </div>
            </div>
          )}

          {/* TAB 3: PRE-TRADE CHECK */}
          {tab === 'pretrade' && hasUsablePortfolio && preTrade && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="block">
                  <span className="text-[10px] text-[#8E919B] uppercase">Instrument</span>
                  <select value={tradeSym} onChange={e => setTradeSym(e.target.value)} className="mt-1 w-full min-h-[38px] rounded-xl border border-white/12 bg-[#101014] px-3 text-xs text-[#F5F1E8]">
                    {data.assets.map(a => <option key={a.symbol} value={a.symbol}>{a.symbol} ({a.sector})</option>)}
                  </select>
                </label>
                <div className="block">
                  <span className="text-[10px] text-[#8E919B] uppercase">Action</span>
                  <div className="mt-1 flex rounded-xl border border-white/12 bg-[#101014] p-0.5">
                    <button type="button" onClick={() => setTradeSide('buy')} className={`flex-1 min-h-[32px] rounded-lg font-medium ${tradeSide === 'buy' ? 'bg-[#42D6A4] text-[#050507]' : 'text-[#8E919B]'}`}>Add / Buy</button>
                    <button type="button" onClick={() => setTradeSide('trim')} className={`flex-1 min-h-[32px] rounded-lg font-medium ${tradeSide === 'trim' ? 'bg-[#FF657C] text-[#050507]' : 'text-[#8E919B]'}`}>Trim</button>
                  </div>
                </div>
                <div className="block">
                  <span className="text-[10px] text-[#8E919B] uppercase">Shift Size</span>
                  <div className="mt-1 flex gap-1">
                    {[5, 10, 15, 25].map(sz => (
                      <button key={sz} type="button" onClick={() => setTradeSizePct(sz)} className={`flex-1 min-h-[36px] rounded-xl border text-[11px] font-medium ${tradeSizePct === sz ? 'border-[#D8B77A]/60 bg-[#D8B77A]/16 text-[#D8B77A]' : 'border-white/10 text-[#8E919B]'}`}>
                        {sz}%
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101014] p-3.5">
                <p className="text-[#C6C9D2]">{preTrade.explanation}</p>
                <span className={`shrink-0 px-3 py-1 rounded-full border text-[11px] font-semibold ${verdictColor}`}>{preTrade.verdict}</span>
              </div>

              <div className="overflow-auto">
                <table className="w-full text-xs text-left tabular">
                  <thead className="text-[#8E919B]">
                    <tr><th className="py-2">Metric</th><th className="py-2">Before</th><th className="py-2">After</th><th className="py-2 text-right">Delta</th></tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    <tr>
                      <td className="py-2.5 text-[#F5F1E8]">Annual Volatility</td>
                      <td>{(preTrade.before.annualVol * 100).toFixed(2)}%</td>
                      <td>{(preTrade.after.annualVol * 100).toFixed(2)}%</td>
                      <td className={`text-right ${preTrade.after.annualVol > preTrade.before.annualVol ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                        {fmtPct((preTrade.after.annualVol - preTrade.before.annualVol) * 100)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 text-[#F5F1E8]">Daily 95% VaR</td>
                      <td>-{preTrade.before.var95DailyPct.toFixed(2)}%</td>
                      <td>-{preTrade.after.var95DailyPct.toFixed(2)}%</td>
                      <td className={`text-right ${preTrade.after.var95DailyPct > preTrade.before.var95DailyPct ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                        {preTrade.after.var95DailyMoney != null && preTrade.before.var95DailyMoney != null
                          ? fmtMoney(preTrade.after.var95DailyMoney - preTrade.before.var95DailyMoney, true)
                          : `${preTrade.after.var95DailyPct - preTrade.before.var95DailyPct >= 0 ? '+' : ''}${(preTrade.after.var95DailyPct - preTrade.before.var95DailyPct).toFixed(2)} pp`}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 text-[#F5F1E8]">Worst Macro Crisis</td>
                      <td className="text-[#FF8799]">{fmtPct(preTrade.before.worstCrisisPct, 1)}</td>
                      <td className="text-[#FF8799]">{fmtPct(preTrade.after.worstCrisisPct, 1)}</td>
                      <td className={`text-right ${preTrade.after.worstCrisisPct < preTrade.before.worstCrisisPct ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
                        {fmtPct(preTrade.after.worstCrisisPct - preTrade.before.worstCrisisPct, 1)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 text-[#F5F1E8]">Effective Bets (N_eff)</td>
                      <td>{preTrade.before.effectiveBets.toFixed(2)}</td>
                      <td>{preTrade.after.effectiveBets.toFixed(2)}</td>
                      <td className={`text-right ${preTrade.after.effectiveBets >= preTrade.before.effectiveBets ? 'text-[#42D6A4]' : 'text-[#FF657C]'}`}>
                        {(preTrade.after.effectiveBets - preTrade.before.effectiveBets >= 0 ? '+' : '')}{(preTrade.after.effectiveBets - preTrade.before.effectiveBets).toFixed(2)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end pt-2 border-t border-white/8">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void apply(preTrade.afterWeights, `${portfolioLabel} (${tradeSide === 'buy' ? '+' : '-'}${tradeSizePct}% ${tradeSym})`)}
                  className="min-h-[38px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold disabled:opacity-40"
                >
                  Apply Trade
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: HEDGE SOLVER */}
          {tab === 'hedge' && hasUsablePortfolio && hedge && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border border-white/10 bg-[#101014] p-4">
                <label className="block space-y-1.5">
                  <div className="flex justify-between text-[11px] tabular">
                    <span className="text-[#8E919B] uppercase">Max Acceptable Crisis Loss</span>
                    <span className="text-[#D8B77A] font-semibold">{targetLossPct}%</span>
                  </div>
                  <input type="range" min={-20} max={-6} step={1} value={targetLossPct} onChange={e => setTargetLossPct(Number(e.target.value))} className="w-full accent-[#D8B77A]" />
                </label>
                <div className="block space-y-1.5">
                  <span className="text-[11px] text-[#8E919B] uppercase block">Hedge Instrument</span>
                  <div className="flex gap-1.5">
                    {(['GOLD', 'ITC', 'USDINR', 'CASH'] as HedgeAsset[]).map(a => (
                      <button key={a} type="button" onClick={() => setHedgeAsset(a)} className={`flex-1 min-h-[34px] rounded-xl border text-[11px] font-medium ${hedgeAsset === a ? 'border-[#D8B77A]/60 bg-[#D8B77A]/16 text-[#D8B77A]' : 'border-white/10 text-[#8E919B]'}`}>
                        {a === 'CASH' ? 'Cash' : a}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#101014] p-4 flex flex-wrap items-center justify-between gap-4 tabular">
                <div className="space-y-1 max-w-md">
                  <div className={`text-[10.5px] tracking-[0.16em] uppercase font-semibold ${hedge.feasible ? 'text-[#68E3B9]' : 'text-[#FBBF24]'}`}>
                    {hedge.feasible ? 'Feasible Hedge Found' : 'Target Not Reached (Max 50% Cap)'}
                  </div>
                  <p className="text-[#C6C9D2]">{hedge.note}</p>
                </div>
                <div className="text-right">
                  <div className="font-display text-4xl text-[#D8B77A]">{hedge.requiredShiftPct}%</div>
                  {hedge.requiredShiftMoney != null && (
                    <div className="text-xs text-[#F5F1E8] mt-0.5">{fmtMoney(hedge.requiredShiftMoney)} shift</div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 tabular">
                <div className="rounded-xl border border-white/8 bg-[#101014] p-3">
                  <div className="text-[10px] text-[#8E919B] uppercase">Worst Crisis ({hedge.worstScenarioName})</div>
                  <div className="text-base font-semibold mt-1">
                    <span className="text-[#FF657C]">{fmtPct(hedge.beforeWorstPct, 1)}</span>
                    <span className="text-[#8E919B] mx-2">→</span>
                    <span className="text-[#68E3B9]">{fmtPct(hedge.afterWorstPct, 1)}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-white/8 bg-[#101014] p-3">
                  <div className="text-[10px] text-[#8E919B] uppercase">Annualized Volatility</div>
                  <div className="text-base font-semibold mt-1">
                    <span className="text-[#F5F1E8]">{(hedge.beforeVol * 100).toFixed(1)}%</span>
                    <span className="text-[#8E919B] mx-2">→</span>
                    <span className="text-[#68E3B9]">{(hedge.afterVol * 100).toFixed(1)}%</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8">
                <span className="text-[10px] text-[#8E919B]">
                  {hedgeAsset === 'CASH' ? 'Cash reserve assumes 0% shock and 0% volatility in crisis mode (not stored as an equity ticker).' : 'Weights blend proportionally across existing holdings.'}
                </span>
                {hedgeAsset !== 'CASH' && hedge.requiredShiftPct > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void apply(hedge.afterWeights, `${portfolioLabel} (+${hedge.requiredShiftPct}% ${hedgeAsset} Hedge)`)}
                    className="min-h-[38px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold disabled:opacity-40"
                  >
                    Apply Hedge
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
