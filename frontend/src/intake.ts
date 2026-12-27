// Zero-effort client-side portfolio intake: broker CSV parsing, plain-English paste parsing,
// and 1-click starter archetypes. All parsing runs locally in the browser; raw files are never uploaded.
import type { HoldingInput } from './types'

export interface StarterTemplate {
  id: string
  name: string
  subtitle: string
  weights: Record<string, number>
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'nifty_core',
    name: 'NIFTY Core Balanced',
    subtitle: 'Broad large-cap Indian core with modest gold hedge',
    weights: {
      NIFTY50: 0.30, HDFCBANK: 0.15, ICICIBANK: 0.12, RELIANCE: 0.15,
      TCS: 0.13, ITC: 0.10, GOLD: 0.05,
    },
  },
  {
    id: 'it_gold_hedge',
    name: 'IT & Gold Export Hedge',
    subtitle: 'Rupee-weakness resilient exporters plus safe-haven gold',
    weights: {
      TCS: 0.25, INFY: 0.20, GOLD: 0.25, USDINR: 0.10, ITC: 0.10, NIFTY50: 0.10,
    },
  },
  {
    id: 'banking_cyclicals',
    name: 'High-Beta Banking & Cyclicals',
    subtitle: 'Credit-cycle & domestic growth tilted allocation',
    weights: {
      HDFCBANK: 0.28, ICICIBANK: 0.24, SBIN: 0.18, TATAMOTORS: 0.15, RELIANCE: 0.15,
    },
  },
  {
    id: 'defensive_dividend',
    name: 'Defensive Dividend & Safe Haven',
    subtitle: 'Lower-beta FMCG staples, gold, and broad index anchor',
    weights: {
      ITC: 0.30, GOLD: 0.25, NIFTY50: 0.20, HDFCBANK: 0.15, TCS: 0.10,
    },
  },
]

const SYMBOL_ALIASES: Record<string, string> = {
  HDFCBANK: 'HDFCBANK', HDFCBANKNS: 'HDFCBANK', HDFCBANKEQ: 'HDFCBANK', HDFC: 'HDFCBANK',
  ICICIBANK: 'ICICIBANK', ICICIBANKNS: 'ICICIBANK', ICICIBANKEQ: 'ICICIBANK', ICICI: 'ICICIBANK',
  SBIN: 'SBIN', SBINNS: 'SBIN', SBINEQ: 'SBIN', SBI: 'SBIN', STATEBANK: 'SBIN',
  RELIANCE: 'RELIANCE', RELIANCENS: 'RELIANCE', RELIANCEEQ: 'RELIANCE', RIL: 'RELIANCE',
  ONGC: 'ONGC', ONGCNS: 'ONGC', ONGCEQ: 'ONGC',
  TCS: 'TCS', TCSNS: 'TCS', TCSEQ: 'TCS', TATACONSULTANCY: 'TCS',
  INFY: 'INFY', INFYNS: 'INFY', INFYEQ: 'INFY', INFOSYS: 'INFY',
  ITC: 'ITC', ITCNS: 'ITC', ITCEQ: 'ITC',
  TATAMOTORS: 'TATAMOTORS', TATAMOTORSNS: 'TATAMOTORS', TATAMOTORSBO: 'TATAMOTORS',
  TMPV: 'TATAMOTORS', TMPVNS: 'TATAMOTORS', TMPVEQ: 'TATAMOTORS', TATAMOTORSPV: 'TATAMOTORS',
  NIFTY50: 'NIFTY50', NIFTY: 'NIFTY50', NSEI: 'NIFTY50', NIFTYBEES: 'NIFTY50', NIFTY50INDEX: 'NIFTY50',
  GOLD: 'GOLD', GOLDBEES: 'GOLD', GOLDM: 'GOLD', GCF: 'GOLD', XAUUSD: 'GOLD', XAU: 'GOLD',
  BRENT: 'BRENT', BZF: 'BRENT', CRUDE: 'BRENT', CRUDEOIL: 'BRENT', OIL: 'BRENT',
  USDINR: 'USDINR', INRX: 'USDINR', USD: 'USDINR', INR: 'USDINR',
}

export function resolveSymbolAlias(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/['"`]/g, '')
    .replace(/[^A-Z0-9]/g, '')
  if (!cleaned) return null
  return SYMBOL_ALIASES[cleaned] ?? null
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++ }
      else inQuotes = !inQuotes
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  cols.push(cur.trim())
  return cols
}

function parseNumberCell(raw: string): number {
  const cleaned = raw.replace(/[₹$,%\s]/g, '').replace(/,/g, '')
  const v = Number(cleaned)
  return Number.isFinite(v) ? v : NaN
}

export interface IntakeParseResult {
  mode: 'quantity' | 'weight'
  holdings: HoldingInput[]
  matchedCount: number
  unmatchedSymbols: string[]
  summary: string
}

export function parseBrokerCsv(csvText: string): IntakeParseResult {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)

  if (lines.length === 0) {
    return { mode: 'quantity', holdings: [], matchedCount: 0, unmatchedSymbols: [], summary: 'CSV file is empty.' }
  }

  const firstCols = splitCsvLine(lines[0]).map(c => c.toLowerCase())
  const symIdxHeader = firstCols.findIndex(c => /instrument|symbol|ticker|stock|scrip|security/.test(c))
  const qtyIdxHeader = firstCols.findIndex(c => /\bqty\b|quantity|shares|units/.test(c))
  const wtIdxHeader = firstCols.findIndex(c => /weight|alloc|%/.test(c))
  const avgIdxHeader = firstCols.findIndex(c => /avg|buy\s*price|cost|purchase/.test(c))

  const hasHeader = symIdxHeader >= 0 || qtyIdxHeader >= 0 || wtIdxHeader >= 0
  const dataLines = hasHeader ? lines.slice(1) : lines

  const symCol = symIdxHeader >= 0 ? symIdxHeader : 0
  const isWeightMode = qtyIdxHeader < 0 && wtIdxHeader >= 0
  const valCol = isWeightMode ? wtIdxHeader : (qtyIdxHeader >= 0 ? qtyIdxHeader : 1)
  const avgCol = avgIdxHeader >= 0 ? avgIdxHeader : (!isWeightMode && firstCols.length >= 3 && !hasHeader ? 2 : -1)

  const bySym = new Map<string, { val: number; costSum: number; costQty: number }>()
  const unmatched = new Set<string>()
  let sawPercent = isWeightMode

  for (const line of dataLines) {
    const cols = splitCsvLine(line)
    if (cols.length < 2) continue
    const rawSym = cols[symCol] || ''
    const rawVal = cols[valCol] || ''
    if (!rawSym || !rawVal) continue
    if (rawVal.includes('%')) sawPercent = true
    const num = parseNumberCell(rawVal)
    if (!Number.isFinite(num) || num <= 0) continue

    const canonical = resolveSymbolAlias(rawSym)
    if (!canonical) {
      unmatched.add(rawSym.trim().slice(0, 24))
      continue
    }

    const existing = bySym.get(canonical) ?? { val: 0, costSum: 0, costQty: 0 }
    existing.val += num
    if (avgCol >= 0 && cols[avgCol]) {
      const px = parseNumberCell(cols[avgCol])
      if (Number.isFinite(px) && px > 0) {
        existing.costSum += px * num
        existing.costQty += num
      }
    }
    bySym.set(canonical, existing)
  }

  const mode: 'quantity' | 'weight' = sawPercent ? 'weight' : 'quantity'
  const holdings: HoldingInput[] = Array.from(bySym.entries()).map(([symbol, entry]) =>
    mode === 'weight'
      ? { symbol, mode: 'weight', weight: Number(entry.val.toFixed(2)) }
      : {
          symbol,
          mode: 'quantity',
          quantity: Number(entry.val.toFixed(4)),
          ...(entry.costQty > 0 ? { avg_buy_price: Number((entry.costSum / entry.costQty).toFixed(2)) } : {}),
        }
  )

  const unmatchedSymbols = Array.from(unmatched)
  if (!holdings.length) {
    return {
      mode,
      holdings: [],
      matchedCount: 0,
      unmatchedSymbols,
      summary: unmatchedSymbols.length
        ? `No supported CHRONOS symbols matched. Unmatched: ${unmatchedSymbols.slice(0, 6).join(', ')}.`
        : 'Could not detect valid holdings rows. Expected columns like Instrument, Qty., Avg. cost.',
    }
  }

  const unmatchedNote = unmatchedSymbols.length
    ? ` Skipped ${unmatchedSymbols.length} unsupported ticker(s): ${unmatchedSymbols.slice(0, 5).join(', ')}${unmatchedSymbols.length > 5 ? '…' : ''}.`
    : ''
  return {
    mode,
    holdings,
    matchedCount: holdings.length,
    unmatchedSymbols,
    summary: `Imported ${holdings.length} ${mode === 'weight' ? 'allocation(s)' : 'holding(s)'} locally in browser.${unmatchedNote}`,
  }
}

export function parsePlainEnglishPortfolio(
  text: string,
  latestPrices: Record<string, number>,
  assetCurrencies: Record<string, string>,
  fxRate: number
): IntakeParseResult {
  const chunks = text
    .split(/[,\n;]+/)
    .map(s => s.trim())
    .filter(Boolean)

  if (!chunks.length) {
    return { mode: 'weight', holdings: [], matchedCount: 0, unmatchedSymbols: [], summary: 'Enter holdings like "50 HDFCBANK, 20 TCS" or "40% Reliance, 60% Gold".' }
  }

  const rawItems: { symbol: string; kind: 'pct' | 'money' | 'qty'; amount: number }[] = []
  const unmatched: string[] = []
  let convertedMoney = false

  for (const chunk of chunks) {
    // Match amount + optional unit (%, k, l, lakh, cr, crore) + optional "in/of" + ticker OR reversed (ticker + amount)
    const cleanChunk = chunk.replace(/\b(in|of|shares?|units?|worth|rs\.?|inr)\b/gi, ' ').replace(/\s+/g, ' ').trim()
    let m = cleanChunk.match(/^(₹)?\s*([\d.,]+)\s*(%|k|l|lakhs?|cr|crores?)?\s+([a-zA-Z0-9._^=-]+)$/i)
    let isMoney = false
    let numStr = ''
    let unit = ''
    let symRaw = ''
    if (m) {
      isMoney = Boolean(m[1]) || /^(k|l|lakh|lakhs|cr|crore|crores)$/i.test(m[3] || '')
      numStr = m[2]
      unit = (m[3] || '').toLowerCase()
      symRaw = m[4]
    } else {
      m = cleanChunk.match(/^([a-zA-Z0-9._^=-]+)\s+(₹)?\s*([\d.,]+)\s*(%|k|l|lakhs?|cr|crores?)?$/i)
      if (m) {
        symRaw = m[1]
        isMoney = Boolean(m[2]) || /^(k|l|lakh|lakhs|cr|crore|crores)$/i.test(m[4] || '')
        numStr = m[3]
        unit = (m[4] || '').toLowerCase()
      }
    }

    if (!symRaw || !numStr) {
      unmatched.push(chunk.slice(0, 28))
      continue
    }

    const canonical = resolveSymbolAlias(symRaw)
    const baseNum = parseNumberCell(numStr)
    if (!canonical || !Number.isFinite(baseNum) || baseNum <= 0) {
      unmatched.push(chunk.slice(0, 28))
      continue
    }

    if (unit === '%') {
      rawItems.push({ symbol: canonical, kind: 'pct', amount: baseNum })
    } else if (isMoney) {
      let mult = 1
      if (unit === 'k') mult = 1_000
      else if (unit === 'l' || unit.startsWith('lakh')) mult = 100_000
      else if (unit === 'cr' || unit.startsWith('crore')) mult = 10_000_000
      rawItems.push({ symbol: canonical, kind: 'money', amount: baseNum * mult })
    } else {
      rawItems.push({ symbol: canonical, kind: 'qty', amount: baseNum })
    }
  }

  if (!rawItems.length) {
    return {
      mode: 'weight',
      holdings: [],
      matchedCount: 0,
      unmatchedSymbols: unmatched,
      summary: 'No valid tickers matched. Try "50 HDFCBANK, 20 TCS, 100 ITC" or "40% Reliance, 40% ICICI, 20% Gold".',
    }
  }

  const allPct = rawItems.every(i => i.kind === 'pct')
  const bySym = new Map<string, number>()

  for (const item of rawItems) {
    if (allPct) {
      bySym.set(item.symbol, (bySym.get(item.symbol) ?? 0) + item.amount)
    } else if (item.kind === 'money') {
      const px = latestPrices[item.symbol] ?? 0
      const pxInr = assetCurrencies[item.symbol] === 'USD' ? px * fxRate : px
      if (pxInr > 0) {
        convertedMoney = true
        bySym.set(item.symbol, (bySym.get(item.symbol) ?? 0) + item.amount / pxInr)
      }
    } else if (item.kind === 'qty') {
      bySym.set(item.symbol, (bySym.get(item.symbol) ?? 0) + item.amount)
    } else {
      // Mixed % with qty/money: treat numeric % as relative weight fallback
      bySym.set(item.symbol, (bySym.get(item.symbol) ?? 0) + item.amount)
    }
  }

  const mode: 'quantity' | 'weight' = allPct ? 'weight' : 'quantity'
  const holdings: HoldingInput[] = Array.from(bySym.entries()).map(([symbol, val]) =>
    mode === 'weight'
      ? { symbol, mode: 'weight', weight: Number(val.toFixed(2)) }
      : { symbol, mode: 'quantity', quantity: Number(val.toFixed(4)) }
  )

  const convNote = convertedMoney ? ' INR amounts converted to approximate units using latest close prices.' : ''
  const unmNote = unmatched.length ? ` Skipped: ${unmatched.slice(0, 4).join(', ')}.` : ''
  return {
    mode,
    holdings,
    matchedCount: holdings.length,
    unmatchedSymbols: unmatched,
    summary: `Parsed ${holdings.length} ${mode === 'weight' ? 'weight(s)' : 'holding(s)'}.${convNote}${unmNote}`,
  }
}
