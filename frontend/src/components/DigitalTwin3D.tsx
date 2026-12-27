import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2, Pause, Play, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import type { AssetMeta, NetworkEdge, ScenarioResponse } from '../types'

interface Props {
  assets: AssetMeta[]
  edges: NetworkEdge[]
  weights: Record<string, number>
  scenario: ScenarioResponse | null
  contagionStep: number
  selectedSymbol: string | null
  onSelect: (symbol: string) => void
  fullViewport?: boolean
  universeMode?: 'market' | 'my'
}

type CameraPreset = 'universe' | 'sector' | 'asset'

const POS_3D: Record<string, [number, number, number]> = {
  NIFTY50:    [ 0.00,  0.00,  0.00],
  BRENT:      [-0.56,  0.66,  0.42],
  USDINR:     [ 0.58,  0.62,  0.38],
  GOLD:       [ 0.00,  0.74, -0.58],
  HDFCBANK:   [-0.86, -0.06, -0.22],
  ICICIBANK:  [-0.64, -0.38,  0.42],
  SBIN:       [-0.90,  0.22,  0.30],
  TCS:        [ 0.88, -0.06, -0.20],
  INFY:       [ 0.66, -0.36,  0.42],
  RELIANCE:   [-0.22,  0.38, -0.74],
  ONGC:       [ 0.24,  0.42, -0.78],
  TATAMOTORS: [-0.26, -0.68, -0.18],
  ITC:        [ 0.30, -0.64, -0.26],
}

const SECTOR_CENTERS: Record<string, [number, number, number]> = {
  Banking: [-0.80, -0.07, 0.16],
  IT: [0.77, -0.21, 0.11],
  Energy: [0.01, 0.40, -0.76],
  Commodity: [-0.28, 0.70, -0.08],
  FX: [0.58, 0.62, 0.38],
  Auto: [-0.26, -0.68, -0.18],
  Consumer: [0.30, -0.64, -0.26],
  Index: [0, 0, 0],
}

export function DigitalTwin3D({
  assets,
  edges,
  weights,
  scenario,
  contagionStep,
  selectedSymbol,
  onSelect,
  fullViewport = false,
  universeMode = 'market',
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [sectorFilter, setSectorFilter] = useState<string>('All')
  const [edgeFilter, setEdgeFilter] = useState<'all' | 'economic' | 'statistical'>('all')
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null)
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('universe')
  const [mode2D, setMode2D] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [controlsSheetOpen, setControlsSheetOpen] = useState(false)
  const [paused, setPaused] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )

  // Camera & multi-touch gesture refs
  const yawRef = useRef(0.22)
  const pitchRef = useRef(0.24)
  const zoomRef = useRef(1.0)
  const targetYawRef = useRef(0.22)
  const targetPitchRef = useRef(0.24)
  const targetZoomRef = useRef(1.0)
  const panRef = useRef({ x: 0, y: 0 })
  const targetPanRef = useRef({ x: 0, y: 0 })
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchDistRef = useRef<number | null>(null)
  const gestureMovedRef = useRef(false)
  const isPanRef = useRef(false)
  const projRef = useRef<{ symbol: string; x: number; y: number; z: number; r: number }[]>([])

  const dust = useMemo(
    () =>
      Array.from({ length: 96 }, (_, i) => ({
        x: ((i * 7919) % 1000) / 1000,
        y: ((i * 104729) % 1000) / 1000,
        r: i % 7 === 0 ? 1.25 : 0.65,
        a: 0.08 + ((i * 31) % 22) / 100,
      })),
    []
  )

  const sectors = useMemo(() => ['All', ...Array.from(new Set(assets.map(a => a.sector)))], [assets])

  const connectedSet = useMemo(() => {
    const focus = hoveredSymbol || selectedSymbol
    if (!focus) return null
    const s = new Set<string>([focus])
    for (const e of edges) {
      if (e.source === focus) s.add(e.target)
      if (e.target === focus) s.add(e.source)
    }
    return s
  }, [edges, hoveredSymbol, selectedSymbol])

  const getImpact = (sym: string): number => {
    if (!scenario) return 0
    const f = scenario.contagion_timeline[Math.min(contagionStep, scenario.contagion_timeline.length - 1)]
    return f?.asset_impacts_pct[sym] ?? 0
  }

  const applyPreset = (preset: CameraPreset) => {
    setCameraPreset(preset)
    if (preset === 'universe') {
      targetYawRef.current = 0.22
      targetPitchRef.current = 0.24
      targetZoomRef.current = 1.0
      targetPanRef.current = { x: 0, y: 0 }
    } else if (preset === 'sector') {
      const sec = sectorFilter !== 'All' ? sectorFilter : (assets.find(a => a.symbol === selectedSymbol)?.sector ?? 'Banking')
      const c = SECTOR_CENTERS[sec] ?? [0, 0, 0]
      targetYawRef.current = Math.atan2(-c[0], c[2] + 0.5) * 0.65
      targetPitchRef.current = Math.max(-0.5, Math.min(0.5, c[1] * 0.5))
      targetZoomRef.current = 1.26
      targetPanRef.current = { x: 0, y: 0 }
    } else if (preset === 'asset' && selectedSymbol && POS_3D[selectedSymbol]) {
      const c = POS_3D[selectedSymbol]
      targetYawRef.current = Math.atan2(-c[0], c[2] + 0.6) * 0.8
      targetPitchRef.current = Math.max(-0.55, Math.min(0.55, c[1] * 0.55))
      targetZoomRef.current = 1.44
      targetPanRef.current = { x: 0, y: 0 }
    }
  }

  const toggleFullscreen = async () => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen?.()
      setIsFullscreen(true)
    } else {
      await document.exitFullscreen?.()
      setIsFullscreen(false)
    }
  }

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    if (mode2D) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let t = 0
    let last = performance.now()
    let tabHidden = document.hidden

    const onVis = () => { tabHidden = document.hidden; last = performance.now() }
    document.addEventListener('visibilitychange', onVis)

    const resize = () => {
      const parent = canvas.parentElement
      if (!parent) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(280, parent.clientWidth)
      const h = Math.max(300, parent.clientHeight)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resize()
    const ro = new ResizeObserver(resize)
    if (canvas.parentElement) ro.observe(canvas.parentElement)

    const project = (p: [number, number, number], w: number, h: number) => {
      const cy = Math.cos(yawRef.current), sy = Math.sin(yawRef.current)
      const cp = Math.cos(pitchRef.current), sp = Math.sin(pitchRef.current)
      const x1 = p[0] * cy - p[2] * sy
      const z1 = p[0] * sy + p[2] * cy
      const y2 = p[1] * cp - z1 * sp
      const z2 = p[1] * sp + z1 * cp
      const isNarrow = w < 640
      const fitR = (isNarrow ? Math.min(w * 0.36, h * 0.31) : Math.min(w * 0.35, h * 0.36)) * zoomRef.current
      const centerOffsetY = isNarrow ? -h * 0.03 : 0
      const persp = 3.6 / (3.6 - z2)
      return {
        x: w * 0.5 + panRef.current.x + x1 * fitR * persp,
        y: h * 0.5 + centerOffsetY + panRef.current.y - y2 * fitR * persp,
        z: z2,
        persp,
      }
    }

    const draw = (now: number) => {
      const dt = tabHidden ? 0 : Math.min(0.05, (now - last) / 1000)
      last = now
      if (!paused && !tabHidden) {
        t += dt
        if (pointersRef.current.size === 0 && cameraPreset === 'universe') {
          targetYawRef.current += dt * 0.06
        }
      }

      yawRef.current += (targetYawRef.current - yawRef.current) * 0.085
      pitchRef.current += (targetPitchRef.current - pitchRef.current) * 0.085
      zoomRef.current += (targetZoomRef.current - zoomRef.current) * 0.085
      panRef.current.x += (targetPanRef.current.x - panRef.current.x) * 0.085
      panRef.current.y += (targetPanRef.current.y - panRef.current.y) * 0.085

      const w = canvas.clientWidth
      const h = canvas.clientHeight
      const isNarrow = w < 640
      ctx.clearRect(0, 0, w, h)

      // Subtle atmospheric aura
      const aura = ctx.createRadialGradient(w * 0.5, h * 0.46, 10, w * 0.5, h * 0.48, Math.max(w, h) * 0.55)
      aura.addColorStop(0, 'rgba(216, 183, 122, 0.085)')
      aura.addColorStop(0.4, 'rgba(42, 34, 24, 0.065)')
      aura.addColorStop(1, 'rgba(5, 5, 7, 0)')
      ctx.fillStyle = aura
      ctx.fillRect(0, 0, w, h)

      // Ambient stardust
      for (const s of dust) {
        ctx.fillStyle = `rgba(245, 241, 232, ${s.a})`
        ctx.beginPath()
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2)
        ctx.fill()
      }

      // Orbital reference rings
      for (const [ry, rad, col] of [
        [0, 1.12, 'rgba(216, 183, 122, 0.16)'],
        [0.44, 0.92, 'rgba(245, 241, 232, 0.07)'],
        [-0.44, 0.92, 'rgba(245, 241, 232, 0.07)'],
      ] as const) {
        ctx.beginPath()
        for (let i = 0; i <= 72; i++) {
          const a = (i / 72) * Math.PI * 2
          const pr = project([Math.cos(a) * rad, ry, Math.sin(a) * rad], w, h)
          if (i === 0) ctx.moveTo(pr.x, pr.y)
          else ctx.lineTo(pr.x, pr.y)
        }
        ctx.strokeStyle = col
        ctx.lineWidth = 0.9
        ctx.stroke()
      }

      const visibleAssets = assets.filter(a => sectorFilter === 'All' || a.sector === sectorFilter)
      const visibleSet = new Set(visibleAssets.map(a => a.symbol))
      const focusSym = hoveredSymbol || selectedSymbol

      const nodeMap: Record<string, { x: number; y: number; z: number; persp: number }> = {}
      for (const a of assets) {
        nodeMap[a.symbol] = project(POS_3D[a.symbol] ?? [0, 0, 0], w, h)
      }

      // Curved trajectories
      for (const e of edges) {
        if (edgeFilter !== 'all' && e.kind !== edgeFilter) continue
        if (!visibleSet.has(e.source) && !visibleSet.has(e.target)) continue
        const p1 = nodeMap[e.source]
        const p2 = nodeMap[e.target]
        if (!p1 || !p2) continue

        const isConn = !focusSym || e.source === focusSym || e.target === focusSym
        const tgtImp = Math.abs(getImpact(e.target))
        const hot = tgtImp > 2.5

        const mx = (p1.x + p2.x) * 0.5
        const my = (p1.y + p2.y) * 0.5 - (isNarrow ? 12 : 18) * Math.sign(e.weight || 1)

        ctx.beginPath()
        ctx.moveTo(p1.x, p1.y)
        ctx.quadraticCurveTo(mx, my, p2.x, p2.y)
        ctx.setLineDash(e.kind === 'statistical' ? [4, 5] : [])

        const alpha = isConn ? (focusSym ? 0.8 : hot ? 0.52 : 0.25) : 0.09
        ctx.strokeStyle = hot && getImpact(e.target) < 0
          ? `rgba(255, 101, 124, ${alpha})`
          : e.kind === 'economic'
            ? `rgba(216, 183, 122, ${alpha})`
            : `rgba(142, 145, 155, ${alpha})`
        ctx.lineWidth = isConn && focusSym ? 1.8 : 0.9 + Math.abs(e.weight) * 0.6
        ctx.stroke()

        if (!paused && !tabHidden && isConn && (hot || (focusSym && isConn))) {
          const u = (t * (0.28 + Math.abs(e.weight) * 0.22) + (e.source.charCodeAt(0) % 7) * 0.14) % 1
          const inv = 1 - u
          const px = inv * inv * p1.x + 2 * inv * u * mx + u * u * p2.x
          const py = inv * inv * p1.y + 2 * inv * u * my + u * u * p2.y
          ctx.beginPath()
          ctx.arc(px, py, focusSym ? 2.4 : 1.9, 0, Math.PI * 2)
          ctx.fillStyle = getImpact(e.target) < 0 ? '#FF657C' : '#42D6A4'
          ctx.fill()
        }
      }
      ctx.setLineDash([])

      // Nodes sorted back-to-front
      const projected = visibleAssets
        .map(a => {
          const p = nodeMap[a.symbol]
          const wt = weights[a.symbol] ?? 0
          const isOwned = wt > 0.001
          const sizeWt = universeMode === 'my' ? (isOwned ? wt : 0.012) : (wt || 0.03)
          const base = isNarrow ? 7.5 + Math.sqrt(sizeWt) * 26 : 9 + Math.sqrt(sizeWt) * 34
          const r = base * Math.min(1.18, p.persp * 0.9)
          return { asset: a, ...p, r, isOwned }
        })
        .sort((a, b) => a.z - b.z)

      projRef.current = projected.map(p => ({ symbol: p.asset.symbol, x: p.x, y: p.y, z: p.z, r: p.r }))

      for (const n of projected) {
        const sym = n.asset.symbol
        const imp = getImpact(sym)
        const isSel = selectedSymbol === sym
        const isHov = hoveredSymbol === sym
        const inFocus = !connectedSet || connectedSet.has(sym)
        const myDim = universeMode === 'my' && !n.isOwned && !isSel && !isHov
        // Improved contrast for inactive nodes (readable on mobile)
        const alpha = myDim ? 0.34 : inFocus ? 1 : 0.44

        const col = imp <= -3.5 ? '#FF657C' : imp > 1.2 ? '#42D6A4' : isSel ? '#D8B77A' : '#E8DCC4'
        ctx.globalAlpha = alpha

        if ((isSel || isHov || Math.abs(imp) > 4.5) && inFocus) {
          const wave = paused ? 0.3 : (t * 0.52 + sym.charCodeAt(0) * 0.08) % 1
          ctx.beginPath()
          ctx.arc(n.x, n.y, n.r + 5 + wave * 14, 0, Math.PI * 2)
          ctx.strokeStyle = imp < -3.5
            ? `rgba(255, 101, 124, ${(1 - wave) * 0.42})`
            : imp > 1.2
              ? `rgba(66, 214, 164, ${(1 - wave) * 0.38})`
              : `rgba(216, 183, 122, ${(1 - wave) * 0.48})`
          ctx.lineWidth = 1.15
          ctx.stroke()
        }

        const grad = ctx.createRadialGradient(n.x - n.r * 0.3, n.y - n.r * 0.3, 1, n.x, n.y, n.r)
        grad.addColorStop(0, '#FFFDF7')
        grad.addColorStop(0.55, col)
        grad.addColorStop(1, '#121216')
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r + (isHov ? 1.8 : 0), 0, Math.PI * 2)
        ctx.fillStyle = grad
        ctx.fill()
        ctx.strokeStyle = isSel ? '#D8B77A' : myDim ? 'rgba(245, 241, 232, 0.25)' : 'rgba(245, 241, 232, 0.42)'
        ctx.lineWidth = isSel ? 2.1 : 0.9
        if (myDim) ctx.setLineDash([2, 2])
        ctx.stroke()
        ctx.setLineDash([])

        // High-contrast label with subtle dark halo
        const showLabel = !isNarrow || inFocus || n.z > -0.25 || isSel
        if (showLabel) {
          const ly = n.y + n.r + (isNarrow ? 11 : 13)
          ctx.font = `${isSel ? 700 : 600} ${isNarrow ? 9.5 : 10.5}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`
          ctx.textAlign = 'center'
          ctx.lineWidth = 3
          ctx.strokeStyle = 'rgba(5, 5, 7, 0.85)'
          ctx.strokeText(sym, n.x, ly)
          ctx.fillStyle = isSel || isHov ? '#FFFFFF' : '#F5F1E8'
          ctx.fillText(sym, n.x, ly)

          if (scenario && (!isNarrow || isSel || inFocus)) {
            const valText = `${imp >= 0 ? '+' : ''}${imp.toFixed(1)}%`
            const vy = ly + (isNarrow ? 10 : 11)
            ctx.font = `500 ${isNarrow ? 8.5 : 9.5}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`
            ctx.strokeText(valText, n.x, vy)
            ctx.fillStyle = imp < 0 ? '#FF8799' : imp > 0 ? '#68E3B9' : '#B5B8C2'
            ctx.fillText(valText, n.x, vy)
          }
        }
        ctx.globalAlpha = 1
      }

      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVis)
      ro.disconnect()
    }
  }, [assets, edges, weights, scenario, contagionStep, selectedSymbol, hoveredSymbol, connectedSet, sectorFilter, edgeFilter, paused, mode2D, dust, cameraPreset, universeMode])

  const hitTest = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect()
    const mx = clientX - rect.left
    const my = clientY - rect.top
    return [...projRef.current].reverse().find(n => Math.hypot(n.x - mx, n.y - my) <= n.r + 12) ?? null
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    if (pointersRef.current.size === 0) {
      gestureMovedRef.current = false
      isPanRef.current = e.shiftKey || e.button === 2
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      gestureMovedRef.current = true
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) {
      if (e.pointerType === 'mouse') {
        setHoveredSymbol(hitTest(e.clientX, e.clientY, e.currentTarget)?.symbol ?? null)
      }
      return
    }
    const prev = pointersRef.current.get(e.pointerId)!
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointersRef.current.size === 2) {
      // Pinch-to-zoom
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      if (pinchDistRef.current && dist > 10) {
        const ratio = dist / pinchDistRef.current
        targetZoomRef.current = Math.max(0.68, Math.min(2.0, targetZoomRef.current * ratio))
      }
      pinchDistRef.current = dist
      gestureMovedRef.current = true
    } else if (pointersRef.current.size === 1) {
      if (Math.hypot(dx, dy) > 2) gestureMovedRef.current = true
      if (isPanRef.current) {
        targetPanRef.current = { x: targetPanRef.current.x + dx, y: targetPanRef.current.y + dy }
      } else {
        targetYawRef.current += dx * 0.0068
        targetPitchRef.current = Math.max(-1.05, Math.min(1.05, targetPitchRef.current + dy * 0.0058))
      }
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasTap = pointersRef.current.size === 1 && !gestureMovedRef.current
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) pinchDistRef.current = null
    if (wasTap) {
      const hit = hitTest(e.clientX, e.clientY, e.currentTarget)
      if (hit) onSelect(hit.symbol)
    }
  }

  return (
    <div ref={containerRef} className={`relative flex flex-col min-h-0 ${isFullscreen ? 'h-[100dvh] bg-[#050507] p-4' : fullViewport ? 'flex-1 h-full' : 'h-full gap-2'}`}>
      {/* Mobile compact toolbar: normal flex row (NEVER overlaps header) */}
      <div className="shrink-0 flex md:hidden items-center gap-2 px-3 py-2 border-b border-white/6 bg-[#07070A]/90">
        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {sectors.map(sec => (
            <button
              key={sec}
              type="button"
              onClick={() => { setSectorFilter(sec); if (sec !== 'All') applyPreset('sector') }}
              className={`shrink-0 min-h-[38px] px-3.5 rounded-full border text-[11px] font-medium transition ${
                sectorFilter === sec
                  ? 'border-[#D8B77A]/70 bg-[#D8B77A]/18 text-[#F5F1E8]'
                  : 'border-white/12 bg-[#101014] text-[#B8BAC2]'
              }`}
            >
              {sec}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setControlsSheetOpen(true)}
          aria-label="Open universe controls"
          className="shrink-0 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-white/15 bg-[#101014] text-[#D8B77A]"
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
      </div>

      {/* Desktop floating controls */}
      <div className={`${fullViewport && !isFullscreen ? 'hidden md:flex absolute top-4 left-6 z-20 flex-col items-start gap-2' : 'hidden md:flex shrink-0 flex-wrap items-center justify-between gap-2 mb-2'} text-[11px]`}>
        <div className="flex flex-wrap gap-1">
          {sectors.map(sec => (
            <button
              key={sec}
              type="button"
              onClick={() => { setSectorFilter(sec); if (sec !== 'All') applyPreset('sector') }}
              className={`min-h-[32px] px-2.5 py-1 rounded-full border transition ${
                sectorFilter === sec
                  ? 'border-[#D8B77A]/70 bg-[#D8B77A]/15 text-[#F5F1E8]'
                  : 'border-white/10 bg-[#101014]/78 text-[#A2A5AF] hover:text-[#F5F1E8]'
              }`}
            >
              {sec}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(['universe', 'sector', 'asset'] as CameraPreset[]).map(p => (
            <button
              key={p}
              type="button"
              onClick={() => applyPreset(p)}
              className={`min-h-[32px] px-2.5 py-1 rounded-full border capitalize transition ${
                cameraPreset === p
                  ? 'border-[#D8B77A]/60 bg-[#D8B77A]/12 text-[#D8B77A]'
                  : 'border-white/10 bg-[#101014]/78 text-[#A2A5AF] hover:text-[#F5F1E8]'
              }`}
            >
              {p}
            </button>
          ))}
          <select
            aria-label="Dependency edge filter"
            value={edgeFilter}
            onChange={e => setEdgeFilter(e.target.value as 'all' | 'economic' | 'statistical')}
            className="min-h-[32px] rounded-full border border-white/10 bg-[#101014]/85 px-2.5 py-1 text-[11px] text-[#F5F1E8]"
          >
            <option value="all">All links</option>
            <option value="economic">Economic</option>
            <option value="statistical">Statistical</option>
          </select>
          <button
            type="button"
            onClick={() => setPaused(p => !p)}
            aria-label={paused ? 'Play orbit' : 'Pause orbit'}
            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-full border border-white/10 bg-[#101014]/82 text-[#F5F1E8] hover:border-[#D8B77A]/50"
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={() => applyPreset('universe')}
            aria-label="Reset camera"
            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-full border border-white/10 bg-[#101014]/82 text-[#F5F1E8] hover:border-[#D8B77A]/50"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setMode2D(m => !m)}
            className="min-h-[32px] px-2.5 py-1 rounded-full border border-white/10 bg-[#101014]/82 text-[#F5F1E8] hover:border-[#D8B77A]/50"
          >
            {mode2D ? '3D' : '2D'}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Toggle fullscreen"
            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-full border border-white/10 bg-[#101014]/82 text-[#F5F1E8] hover:border-[#D8B77A]/50"
          >
            {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Canvas or Accessible 2D Table */}
      {mode2D ? (
        <div className={`flex-1 min-h-0 overflow-auto ${fullViewport ? 'm-3 md:mt-28 md:mx-6 md:mb-24' : 'max-h-[480px]'} spatial-panel rounded-2xl`}>
          <table className="w-full text-xs text-left tabular">
            <thead className="text-[#8E919B] border-b border-white/10 sticky top-0 bg-[#101014]">
              <tr>
                <th className="p-3">Asset</th>
                <th className="p-3">Sector</th>
                <th className="p-3">Exposure</th>
                <th className="p-3 text-right">Impact</th>
              </tr>
            </thead>
            <tbody>
              {assets
                .filter(a => sectorFilter === 'All' || a.sector === sectorFilter)
                .map(a => {
                  const imp = getImpact(a.symbol)
                  return (
                    <tr
                      key={a.symbol}
                      onClick={() => onSelect(a.symbol)}
                      className={`border-b border-white/5 hover:bg-white/5 cursor-pointer ${selectedSymbol === a.symbol ? 'bg-[#D8B77A]/10' : ''}`}
                    >
                      <td className="p-3 font-medium text-[#F5F1E8]">{a.symbol} <span className="text-[#8E919B] hidden sm:inline">{a.name}</span></td>
                      <td className="p-3 text-[#8E919B]">{a.sector}</td>
                      <td className="p-3 text-[#F5F1E8]">{((weights[a.symbol] ?? 0) * 100).toFixed(1)}%</td>
                      <td className={`p-3 text-right font-semibold ${imp < 0 ? 'text-[#FF657C]' : imp > 0 ? 'text-[#42D6A4]' : 'text-[#8E919B]'}`}>
                        {imp >= 0 ? '+' : ''}{imp.toFixed(2)}%
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={`relative w-full ${isFullscreen || fullViewport ? 'flex-1 min-h-0' : 'h-[500px] rounded-2xl border border-white/10 bg-[#050507]'} overflow-hidden`}>
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={e => e.preventDefault()}
            onWheel={e => {
              e.preventDefault()
              targetZoomRef.current = Math.max(0.68, Math.min(2.0, targetZoomRef.current - e.deltaY * 0.001))
            }}
            className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
            aria-label="Interactive 3D Financial Universe"
          />
          {/* Legend safely contained inside canvas area (never overlaps nav or header) */}
          <div className="pointer-events-none hidden md:flex absolute bottom-[78px] left-1/2 -translate-x-1/2 flex-wrap justify-center gap-4 text-[10px] text-[#A2A5AF]">
            <span>Solid gold = economic link</span>
            <span>Dashed = statistical corr. (not causation)</span>
            <span>Drag orbit · Scroll zoom · Click body</span>
          </div>
          <div className="pointer-events-none md:hidden absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9.5px] text-[#A2A5AF]/95 bg-[#050507]/75 px-2.5 py-1 rounded-full border border-white/10">
            Solid = economic · Dashed = statistical · Pinch zoom
          </div>
        </div>
      )}

      {/* Mobile Contextual Bottom Sheet for Universe Controls */}
      {controlsSheetOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex items-end">
          <button
            type="button"
            aria-label="Close controls"
            onClick={() => setControlsSheetOpen(false)}
            className="backdrop-enter absolute inset-0 bg-black/65"
          />
          <div className="sheet-enter relative w-full rounded-t-3xl border-t border-white/15 bg-[#101014] px-5 pt-4 pb-safe flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="font-display text-lg text-[#F5F1E8]">Universe Controls</span>
              <button type="button" onClick={() => setControlsSheetOpen(false)} aria-label="Close" className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <div className="text-[10.5px] tracking-widest uppercase text-[#8E919B] mb-2">Camera Preset</div>
              <div className="grid grid-cols-3 gap-2">
                {(['universe', 'sector', 'asset'] as CameraPreset[]).map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => { applyPreset(p); setControlsSheetOpen(false) }}
                    className={`min-h-[44px] rounded-xl border text-xs font-medium capitalize ${
                      cameraPreset === p ? 'border-[#D8B77A] bg-[#D8B77A]/15 text-[#D8B77A]' : 'border-white/10 bg-white/5 text-[#F5F1E8]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] tracking-widest uppercase text-[#8E919B] mb-2">Dependency Links</div>
              <div className="grid grid-cols-3 gap-2">
                {([['all', 'All'], ['economic', 'Economic'], ['statistical', 'Statistical']] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => { setEdgeFilter(val); setControlsSheetOpen(false) }}
                    className={`min-h-[44px] rounded-xl border text-xs font-medium ${
                      edgeFilter === val ? 'border-[#D8B77A] bg-[#D8B77A]/15 text-[#D8B77A]' : 'border-white/10 bg-white/5 text-[#F5F1E8]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 pb-2">
              <button
                type="button"
                onClick={() => { setPaused(p => !p); setControlsSheetOpen(false) }}
                className="min-h-[44px] rounded-xl border border-white/12 bg-white/5 text-xs font-medium text-[#F5F1E8]"
              >
                {paused ? 'Play Orbit' : 'Pause Orbit'}
              </button>
              <button
                type="button"
                onClick={() => { applyPreset('universe'); setControlsSheetOpen(false) }}
                className="min-h-[44px] rounded-xl border border-white/12 bg-white/5 text-xs font-medium text-[#F5F1E8]"
              >
                Reset View
              </button>
              <button
                type="button"
                onClick={() => { setMode2D(m => !m); setControlsSheetOpen(false) }}
                className="min-h-[44px] rounded-xl border border-white/12 bg-white/5 text-xs font-medium text-[#F5F1E8]"
              >
                {mode2D ? '3D View' : '2D Table'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
