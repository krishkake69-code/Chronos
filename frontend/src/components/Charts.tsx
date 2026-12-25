import { useState } from 'react'
import type { BacktestSeries, OptimizationResponse, SimulationResponse } from '../types'

export function Sparkline({ values, color = '#D8B77A', height = 28 }: { values: number[]; color?: string; height?: number }) {
  if (!values || values.length < 2) return null
  const W = 120, H = height
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(1e-6, max - min)
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * W
    const y = H - 3 - ((v - min) / range) * (H - 6)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-24 h-7 shrink-0" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.7} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export function SectorImpactChart({ sectors }: { sectors: Record<string, number> }) {
  const entries = Object.entries(sectors).sort((a, b) => a[1] - b[1])
  const maxAbs = Math.max(...entries.map(([, v]) => Math.abs(v)), 1)
  return (
    <div className="flex flex-col gap-2 text-xs tabular">
      {entries.map(([sec, val]) => {
        const pctW = (Math.abs(val) / maxAbs) * 100
        const neg = val < 0
        return (
          <div key={sec} className="grid grid-cols-[96px_1fr_58px] items-center gap-2.5">
            <span className="text-[#F5F1E8]/85 truncate">{sec}</span>
            <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${neg ? 'bg-[#FF657C]' : 'bg-[#42D6A4]'}`}
                style={{ width: `${Math.max(4, pctW)}%` }}
              />
            </div>
            <span className={`text-right font-semibold ${neg ? 'text-[#FF657C]' : 'text-[#42D6A4]'}`}>
              {val >= 0 ? '+' : ''}{val.toFixed(1)}%
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function FanChart({ sim }: { sim: SimulationResponse }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const days = sim.percentile_days
  const { p5, p10, p25, p50, p75, p90, p95 } = sim.percentile_bands
  const W = 740, H = 285, L = 52, R = 18, T = 18, B = 32
  const pw = W - L - R, ph = H - T - B
  const minV = Math.min(...p5) * 0.96
  const maxV = Math.max(...p95) * 1.03
  const x = (i: number) => L + (i / Math.max(1, days.length - 1)) * pw
  const y = (v: number) => T + ph - ((v - minV) / Math.max(0.01, maxV - minV)) * ph

  const bandPath = (hi: number[], lo: number[]) => {
    const top = hi.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
    const bot = [...lo].reverse().map((v, i) => `L${x(lo.length - 1 - i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
    return `${top} ${bot} Z`
  }

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto"
        role="img"
        aria-label="Monte Carlo percentile fan chart"
        onPointerMove={e => {
          const r = e.currentTarget.getBoundingClientRect()
          const sx = ((e.clientX - r.left) / r.width) * W
          const frac = Math.max(0, Math.min(1, (sx - L) / pw))
          setHoverIdx(Math.round(frac * (days.length - 1)))
        }}
        onPointerLeave={() => setHoverIdx(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map(f => {
          const val = minV + (maxV - minV) * f
          return (
            <g key={f}>
              <line x1={L} y1={y(val)} x2={W - R} y2={y(val)} stroke="rgba(148,163,184,0.11)" />
              <text x={L - 8} y={y(val) + 4} fill="#8b9db5" fontSize={10} textAnchor="end">{val.toFixed(2)}x</text>
            </g>
          )
        })}
        <path d={bandPath(p95, p5)} fill="rgba(216,183,122,0.09)" />
        <path d={bandPath(p90, p10)} fill="rgba(245,241,232,0.07)" />
        <path d={bandPath(p75, p25)} fill="rgba(216,183,122,0.18)" />
        <polyline points={p50.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke="#D8B77A" strokeWidth={2.4} />
        {hoverIdx !== null && (
          <g>
            <line x1={x(hoverIdx)} y1={T} x2={x(hoverIdx)} y2={T + ph} stroke="rgba(245,241,232,0.45)" strokeDasharray="3 3" />
            <circle cx={x(hoverIdx)} cy={y(p50[hoverIdx])} r={4} fill="#D8B77A" stroke="#050507" strokeWidth={1.5} />
          </g>
        )}
        <text x={L} y={H - 8} fill="#8b9db5" fontSize={10}>Day {days[0]}</text>
        <text x={L + pw / 2} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="middle">Simulation Horizon ({sim.horizon_days} trading days)</text>
        <text x={W - R} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="end">Day {days[days.length - 1]}</text>
      </svg>
      {hoverIdx !== null && (
        <div className="pointer-events-none absolute top-2 right-4 rounded-lg border border-cyan-400/35 bg-[#060910]/95 px-3 py-2 text-[11px] tabular text-slate-200 shadow-xl">
          <div className="font-semibold text-cyan-300">Day {days[hoverIdx]}</div>
          <div>p95: {p95[hoverIdx].toFixed(2)}x · p50: {p50[hoverIdx].toFixed(2)}x · p5: {p5[hoverIdx].toFixed(2)}x</div>
        </div>
      )}
    </div>
  )
}

export function HistogramChart({ sim }: { sim: SimulationResponse }) {
  const bins = sim.histogram_bins
  const counts = sim.histogram_counts
  const maxC = Math.max(...counts, 1)
  const W = 420, H = 285, L = 32, R = 14, T = 22, B = 32
  const pw = W - L - R, ph = H - T - B
  const bw = pw / Math.max(1, counts.length)
  const minB = bins[0] ?? -0.5, maxB = bins[bins.length - 1] ?? 0.5
  const xVal = (v: number) => L + ((v - minB) / Math.max(0.01, maxB - minB)) * pw
  const varX = xVal(-sim.var_95)
  const cvarX = xVal(-sim.cvar_95)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Terminal return distribution histogram">
      {counts.map((c, i) => {
        const bh = (c / maxC) * ph
        const isLoss = bins[i] < 0
        return (
          <rect
            key={i}
            x={L + i * bw + 1}
            y={T + ph - bh}
            width={Math.max(2, bw - 2)}
            height={bh}
            rx={2}
            fill={isLoss ? 'rgba(255,101,124,0.72)' : 'rgba(216,183,122,0.68)'}
          />
        )
      })}
      {varX >= L && varX <= W - R && (
        <g>
          <line x1={varX} y1={T} x2={varX} y2={T + ph} stroke="#fbbf24" strokeWidth={1.5} strokeDasharray="3 3" />
          <text x={varX} y={T - 5} fill="#fbbf24" fontSize={9.5} textAnchor="middle">VaR95</text>
        </g>
      )}
      {cvarX >= L && cvarX <= W - R && (
        <g>
          <line x1={cvarX} y1={T} x2={cvarX} y2={T + ph} stroke="#fb7185" strokeWidth={1.5} strokeDasharray="3 3" />
          <text x={cvarX} y={T + 10} fill="#fb7185" fontSize={9.5} textAnchor="end">CVaR95</text>
        </g>
      )}
      <text x={L} y={H - 8} fill="#8b9db5" fontSize={10}>{(minB * 100).toFixed(0)}%</text>
      <text x={L + pw / 2} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="middle">Terminal Return</text>
      <text x={W - R} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="end">{(maxB * 100).toFixed(0)}%</text>
    </svg>
  )
}

export function FrontierChart({ opt }: { opt: OptimizationResponse }) {
  const [hovered, setHovered] = useState<string | null>(null)
  const pts = opt.efficient_frontier
  const allVol = [...pts.map(p => p.volatility), ...opt.portfolios.map(p => p.volatility_annual)]
  const allRet = [...pts.map(p => p.expected_return), ...opt.portfolios.map(p => p.expected_return_annual)]
  const minV = Math.min(...allVol) * 0.9, maxV = Math.max(...allVol) * 1.08
  const minR = Math.min(...allRet) * 0.9, maxR = Math.max(...allRet) * 1.08
  const W = 580, H = 275, L = 52, R = 20, T = 18, B = 34
  const pw = W - L - R, ph = H - T - B
  const x = (v: number) => L + ((v - minV) / Math.max(0.01, maxV - minV)) * pw
  const y = (r: number) => T + ph - ((r - minR) / Math.max(0.01, maxR - minR)) * ph

  const active = opt.portfolios.find(p => p.id === hovered)

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Efficient frontier">
        {[0, 0.5, 1].map(f => {
          const r = minR + (maxR - minR) * f
          return (
            <g key={f}>
              <line x1={L} y1={y(r)} x2={W - R} y2={y(r)} stroke="rgba(148,163,184,0.11)" />
              <text x={L - 8} y={y(r) + 4} fill="#8b9db5" fontSize={10} textAnchor="end">{(r * 100).toFixed(1)}%</text>
            </g>
          )
        })}
        <polyline points={pts.map(p => `${x(p.volatility).toFixed(1)},${y(p.expected_return).toFixed(1)}`).join(' ')} fill="none" stroke="#D8B77A" strokeWidth={2.2} />
        {opt.portfolios.map((p, idx) => {
          const col = p.id === 'cvar_min' ? '#42D6A4' : p.id === 'current' ? '#FF657C' : '#F5F1E8'
          const cy = y(p.expected_return_annual)
          const dy = idx % 2 === 0 ? -9 : 14
          return (
            <g key={p.id} onPointerEnter={() => setHovered(p.id)} onPointerLeave={() => setHovered(null)} className="cursor-pointer">
              <circle cx={x(p.volatility_annual)} cy={cy} r={hovered === p.id ? 7 : 5.5} fill={col} stroke="#060910" strokeWidth={1.5} />
              <text x={x(p.volatility_annual) + 8} y={cy + (dy > 0 ? 10 : -4)} fill="#cbd5e1" fontSize={9.5}>{p.name.split(' ')[0]}</text>
            </g>
          )
        })}
        <text x={L + pw / 2} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="middle">Annualized Volatility</text>
      </svg>
      {active && (
        <div className="pointer-events-none absolute top-2 right-3 rounded-lg border border-indigo-400/40 bg-[#060910]/95 px-3 py-2 text-[11px] tabular text-slate-200">
          <div className="font-semibold text-indigo-300">{active.name}</div>
          <div>Return {(active.expected_return_annual * 100).toFixed(1)}% · Vol {(active.volatility_annual * 100).toFixed(1)}% · Sharpe {active.sharpe_ratio.toFixed(2)}</div>
        </div>
      )}
    </div>
  )
}

export function AllocationBarChart({ symbols, current, optimized }: { symbols: string[]; current: Record<string, number>; optimized: Record<string, number> }) {
  const maxW = Math.max(...symbols.flatMap(s => [current[s] ?? 0, optimized[s] ?? 0]), 0.1)
  return (
    <div className="flex flex-col gap-2 text-xs tabular max-h-[260px] overflow-auto pr-1">
      {symbols.map(sym => {
        const c = (current[sym] ?? 0) * 100
        const o = (optimized[sym] ?? 0) * 100
        return (
          <div key={sym} className="grid grid-cols-[84px_1fr_76px] items-center gap-2">
            <span className="font-medium text-slate-200">{sym}</span>
            <div className="flex flex-col gap-1">
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-amber-400/85 rounded-full" style={{ width: `${(c / (maxW * 100)) * 100}%` }} />
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-emerald-400/85 rounded-full" style={{ width: `${(o / (maxW * 100)) * 100}%` }} />
              </div>
            </div>
            <span className="text-right text-[10.5px] text-slate-400">{c.toFixed(1)} → <strong className="text-emerald-300">{o.toFixed(1)}%</strong></span>
          </div>
        )
      })}
    </div>
  )
}

export function BacktestChart({ strategies, dates }: { strategies: BacktestSeries[]; dates: string[] }) {
  const colors = ['#8E919B', '#F5F1E8', '#42D6A4', '#D8B77A']
  const allVals = strategies.flatMap(s => s.cumulative_returns)
  const minV = Math.min(...allVals, -0.05) * 1.1
  const maxV = Math.max(...allVals, 0.05) * 1.1
  const W = 740, H = 260, L = 52, R = 18, T = 16, B = 30
  const pw = W - L - R, ph = H - T - B
  const x = (i: number) => L + (i / Math.max(1, dates.length - 1)) * pw
  const y = (v: number) => T + ph - ((v - minV) / Math.max(0.01, maxV - minV)) * ph

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-4 text-[11px] text-slate-300">
        {strategies.map((s, idx) => (
          <span key={s.strategy} className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-full" style={{ background: colors[idx % colors.length] }} />
            {s.strategy}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Out-of-sample cumulative returns">
        {[0, 0.5, 1].map(f => {
          const val = minV + (maxV - minV) * f
          return (
            <g key={f}>
              <line x1={L} y1={y(val)} x2={W - R} y2={y(val)} stroke="rgba(148,163,184,0.12)" />
              <text x={L - 8} y={y(val) + 4} fill="#8b9db5" fontSize={10} textAnchor="end">{(val * 100).toFixed(0)}%</text>
            </g>
          )
        })}
        {strategies.map((s, idx) => (
          <polyline
            key={s.strategy}
            points={s.cumulative_returns.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
            fill="none"
            stroke={colors[idx % colors.length]}
            strokeWidth={idx >= 2 ? 2.2 : 1.5}
          />
        ))}
        <text x={L} y={H - 8} fill="#8b9db5" fontSize={10}>{dates[0]}</text>
        <text x={W - R} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="end">{dates[dates.length - 1]}</text>
      </svg>
    </div>
  )
}

export function DrawdownChart({ strategies, dates }: { strategies: BacktestSeries[]; dates: string[] }) {
  const colors = ['#8E919B', '#F5F1E8', '#42D6A4', '#D8B77A']
  const minV = Math.min(...strategies.flatMap(s => s.drawdowns), -0.05) * 1.1
  const W = 740, H = 160, L = 52, R = 18, T = 12, B = 26
  const pw = W - L - R, ph = H - T - B
  const x = (i: number) => L + (i / Math.max(1, dates.length - 1)) * pw
  const y = (v: number) => T + ((0 - v) / Math.max(0.01, 0 - minV)) * ph

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Out-of-sample drawdowns">
      <line x1={L} y1={y(0)} x2={W - R} y2={y(0)} stroke="rgba(148,163,184,0.22)" />
      <text x={L - 8} y={y(minV) + 3} fill="#8b9db5" fontSize={10} textAnchor="end">{(minV * 100).toFixed(0)}%</text>
      {strategies.map((s, idx) => (
        <polyline
          key={s.strategy}
          points={s.drawdowns.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
          fill="none"
          stroke={colors[idx % colors.length]}
          strokeWidth={1.6}
          strokeOpacity={0.9}
        />
      ))}
      <text x={L} y={H - 6} fill="#8b9db5" fontSize={10}>{dates[0]}</text>
      <text x={W - R} y={H - 6} fill="#8b9db5" fontSize={10} textAnchor="end">{dates[dates.length - 1]}</text>
    </svg>
  )
}

export function ReplayChart({ dates, prices, symbols, idx }: { dates: string[]; prices: Record<string, number[]>; symbols: string[]; idx: number }) {
  const colors = ['#22d3ee', '#fb7185', '#fbbf24', '#34d399', '#818cf8']
  const W = 740, H = 220, L = 48, R = 18, T = 16, B = 28
  const pw = W - L - R, ph = H - T - B
  const norm = (sym: string) => prices[sym].map(v => (v / prices[sym][0]) * 100)
  const series = symbols.map(s => ({ sym: s, vals: norm(s) }))
  const minV = Math.min(...series.flatMap(s => s.vals)) * 0.96
  const maxV = Math.max(...series.flatMap(s => s.vals)) * 1.04
  const step = Math.max(1, Math.floor(dates.length / 180))
  const x = (i: number) => L + (i / Math.max(1, dates.length - 1)) * pw
  const y = (v: number) => T + ph - ((v - minV) / Math.max(1, maxV - minV)) * ph

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
        {series.map((s, k) => (
          <span key={s.sym} className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-full" style={{ background: colors[k % colors.length] }} />
            {s.sym}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Normalized crisis replay prices">
        <rect x={x(160)} y={T} width={x(185) - x(160)} height={ph} fill="rgba(251,113,133,0.09)" />
        <rect x={x(360)} y={T} width={x(395) - x(360)} height={ph} fill="rgba(251,191,36,0.09)" />
        <rect x={x(540)} y={T} width={x(585) - x(540)} height={ph} fill="rgba(129,140,248,0.10)" />
        {series.map((s, k) => {
          const pts: string[] = []
          for (let i = 0; i < s.vals.length; i += step) {
            pts.push(`${x(i).toFixed(1)},${y(s.vals[i]).toFixed(1)}`)
          }
          return <polyline key={s.sym} points={pts.join(' ')} fill="none" stroke={colors[k % colors.length]} strokeWidth={1.7} />
        })}
        <line x1={x(idx)} y1={T} x2={x(idx)} y2={T + ph} stroke="#eef4fb" strokeWidth={1.4} strokeDasharray="3 3" />
        <text x={L - 6} y={y(100) + 3} fill="#8b9db5" fontSize={10} textAnchor="end">100</text>
        <text x={L} y={H - 8} fill="#8b9db5" fontSize={10}>{dates[0]}</text>
        <text x={W - R} y={H - 8} fill="#8b9db5" fontSize={10} textAnchor="end">{dates[dates.length - 1]}</text>
      </svg>
    </div>
  )
}
