'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createChart, AreaSeries, ColorType, type UTCTimestamp } from 'lightweight-charts'
import { useTerminal } from '@/lib/terminal/store'
import { getStream, now } from '@/lib/terminal/stream-client'
import { usePoll } from '@/lib/terminal/hooks'
import { aggregate, timeframeMs } from '@/lib/terminal/indicators'
import { symbolMeta, GREEN, RED } from '@/lib/terminal/constants'
import { chartPalette, useThemeMode } from '@/lib/terminal/theme'
import { fmtPrice, fmtCompact, fmtUsd, fmtClock, fmtPct, fmtTime, fmtQty } from '@/lib/terminal/format'
import { PanelHeader, SourceBadge, StatCard, AsOf } from './panel-kit'
import { cn } from '@/lib/utils'
import { ArrowUpDown } from 'lucide-react'
import type { FuturesHistory } from '@/lib/terminal/types'
const LEVS = [
  { lev: 10, w: 0.45, color: 'rgba(234,57,67,0.75)' },
  { lev: 25, w: 0.30, color: 'rgba(234,57,67,0.55)' },
  { lev: 50, w: 0.15, color: 'rgba(234,57,67,0.35)' },
  { lev: 100, w: 0.10, color: 'rgba(234,57,67,0.22)' },
]

export default function FuturesPanel() {
  const { symbol } = useTerminal()
  const meta = symbolMeta(symbol)
  const [hist, setHist] = useState<FuturesHistory | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const oiChartRef = useRef<HTMLDivElement>(null)
  const oiLwRef = useRef<ReturnType<typeof createChart> | null>(null)
  const oiSeriesRef = useRef<ReturnType<ReturnType<typeof createChart>['addSeries']> | null>(null)
  const liqMapRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/futures-history?symbol=${symbol}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => { if (alive) { if (j.error) setErr(j.error); else { setHist(j); setErr(null) } } })
      .catch(() => alive && setErr('fetch failed'))
    const id = setInterval(() => {
      fetch(`/api/futures-history?symbol=${symbol}`, { cache: 'no-store' })
        .then((r) => r.json())
        .then((j) => { if (alive && !j.error) setHist(j) })
        .catch(() => {})
    }, 60_000)
    return () => { alive = false; clearInterval(id) }
  }, [symbol])

  // Live-accumulated OI (stream polls OI every 10s) — the fallback series
  // when the REST OI-history endpoint returns nothing.
  const liveOi = usePoll(() => getStream().oiHistory, 5000)
  const oiSeries = useMemo(
    () => (hist?.oiHistory?.length ? hist.oiHistory : liveOi.map((o) => ({ t: o.t, oi: o.oi, usd: o.usd }))).filter((o) => o.usd > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist?.oiHistory, liveOi.length],
  )
  const oiFromLive = !hist?.oiHistory?.length && oiSeries.length > 0

  // OI history chart
  useEffect(() => {
    if (!oiChartRef.current) return
    if (!oiLwRef.current) {
      const pal = chartPalette()
      const chart = createChart(oiChartRef.current, {
        layout: { background: { type: ColorType.Solid, color: pal.bg } as const, textColor: pal.text, fontSize: 10, attributionLogo: false },
        grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
        rightPriceScale: { borderColor: pal.grid },
        timeScale: { borderColor: pal.grid, timeVisible: true, secondsVisible: false },
        height: 150, autoSize: false,
      })
      oiLwRef.current = chart
      oiSeriesRef.current = chart.addSeries(AreaSeries, {
        lineColor: '#4da3ff', topColor: 'rgba(77,163,255,0.25)', bottomColor: 'rgba(77,163,255,0.02)', lineWidth: 1,
        priceLineVisible: false, lastValueVisible: true,
      })
    }
    // lightweight-charts needs strictly ascending, unique times
    const seen = new Set<number>()
    const data = oiSeries
      .map((o) => ({ time: Math.floor(o.t / 1000) as UTCTimestamp, value: o.usd }))
      .sort((a, b) => (a.time as number) - (b.time as number))
      .filter((p) => { if (seen.has(p.time as number)) return false; seen.add(p.time as number); return true })
    oiSeriesRef.current?.setData(data)
  }, [oiSeries])

  useEffect(() => () => { oiLwRef.current?.remove(); oiLwRef.current = null; oiSeriesRef.current = null }, [])

  const mark = usePoll(() => getStream().mark, 1000)
  const oi = usePoll(() => getStream().oi, 2000)
  const liqsRaw = usePoll(() => getStream().liqs.slice(-40).reverse(), 500)
  const [liqSort, setLiqSort] = useState<{ key: 't' | 'p' | 'q' | 'notional'; dir: 1 | -1 }>({ key: 't', dir: -1 })
  const liqs = useMemo(() => {
    const val = { t: (l: typeof liqsRaw[number]) => l.t, p: (l: typeof liqsRaw[number]) => l.p, q: (l: typeof liqsRaw[number]) => l.q, notional: (l: typeof liqsRaw[number]) => l.p * l.q }
    return [...liqsRaw].sort((a, b) => (val[liqSort.key](a) - val[liqSort.key](b)) * liqSort.dir)
  }, [liqsRaw, liqSort])
  const theme = useThemeMode()
  // re-theme the OI chart when day/night flips
  useEffect(() => {
    const pal = chartPalette(theme)
    if (oiLwRef.current) {
      try {
        oiLwRef.current.applyOptions({
          layout: { background: { type: ColorType.Solid, color: pal.bg }, textColor: pal.text },
          grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
          rightPriceScale: { borderColor: pal.grid },
          timeScale: { borderColor: pal.grid },
        })
      } catch { /* chart mid-teardown */ }
    }
  }, [theme])
  const candles = usePoll(() => getStream().klines, 2000)
  const liqStats = usePoll(() => {
    const t = now() - 15 * 60_000
    const recent = getStream().liqs.filter((l) => l.t >= t)
    let longs = 0, shorts = 0
    // forceOrder side is the CLOSING order: SELL closes a long, BUY closes a
    // short. (The old code had this backwards in the stats card.)
    for (const l of recent) { const n = l.p * l.q; if (l.side === 'SELL') longs += n; else shorts += n }
    return { longs, shorts, count: recent.length }
  }, 1000)

  // ---- estimated liquidation map from recent 1m candles × leverage buckets
  const liqMap = useMemo(() => {
    if (!candles.length) return null
    const tfMs = timeframeMs('1m')
    const win = aggregate(candles, tfMs).slice(-120)
    const totalV = win.reduce((a, c) => a + c.v, 0)
    if (totalV <= 0) return null
    const last = win[win.length - 1].c
    const binPct = 0.001 // 0.1% bins
    const longBins = new Map<number, number>()
    const shortBins = new Map<number, number>()
    for (const c of win) {
      const entry = (c.h + c.l + c.c) / 3
      const share = c.v / totalV
      for (const { lev, w } of LEVS) {
        const notional = share * w
        const longPx = entry * (1 - 1 / lev)
        const shortPx = entry * (1 + 1 / lev)
        const lb = Math.round(Math.log(longPx / last) / binPct)
        const sb = Math.round(Math.log(shortPx / last) / binPct)
        longBins.set(lb, (longBins.get(lb) ?? 0) + notional)
        shortBins.set(sb, (shortBins.get(sb) ?? 0) + notional)
      }
    }
    return { last, longBins, shortBins, binPct }
  }, [candles])

  // draw liquidation map
  useEffect(() => {
    const el = liqMapRef.current
    if (!el || !liqMap) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = el.parentElement!.clientWidth, h = 170
    el.width = w * dpr; el.height = h * dpr
    el.style.width = `${w}px`; el.style.height = `${h}px`
    const ctx = el.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const pal = chartPalette()
    ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, w, h)
    const maxPct = 0.05 // ±5%
    const xOf = (pct: number) => 56 + ((pct + maxPct) / (2 * maxPct)) * (w - 66)
    const axis = 8
    const rows = 14
    const rowH = (h - axis - 14) / rows
    // grid
    ctx.strokeStyle = pal.grid; ctx.fillStyle = pal.text; ctx.font = '9px ui-monospace, monospace'
    for (let i = 0; i <= 8; i++) {
      const pct = -maxPct + (2 * maxPct * i) / 8
      const x = xOf(pct)
      ctx.beginPath(); ctx.moveTo(x, 4); ctx.lineTo(x, h - 14); ctx.stroke()
      ctx.textAlign = 'center'
      ctx.fillText(`${pct >= 0 ? '+' : ''}${(pct * 100).toFixed(1)}%`, x, h - 3)
    }
    const maxNotional = Math.max(...[...liqMap.longBins.values(), ...liqMap.shortBins.values()], 0.0001)
    for (const [bins, color, dir] of [[liqMap.shortBins, 'rgba(234,57,67,0.6)', 1], [liqMap.longBins, 'rgba(22,199,132,0.6)', -1]] as const) {
      for (const [b, n] of bins) {
        const pct = b * liqMap.binPct
        if (Math.abs(pct) > maxPct) continue
        const x0 = dir === 1 ? xOf(0) : xOf(pct)
        const wpx = (n / maxNotional) * (w - 66) * 0.48
        // Canvas y grows downward: positive pct (above mark) must map to the
        // TOP half. The old mapping put long-liq bins (negative pct) on top,
        // contradicting the "long liqs (below)" legend.
        const y = 6 + ((maxPct - pct) / (2 * maxPct)) * (h - axis - 18)
        ctx.fillStyle = color
        ctx.fillRect(dir === 1 ? x0 : x0 - wpx, y - 2, wpx, 4)
      }
    }
    // current price
    ctx.strokeStyle = '#f0b90b'; ctx.setLineDash([4, 3])
    ctx.beginPath(); ctx.moveTo(xOf(0), 4); ctx.lineTo(xOf(0), h - 14); ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = '#f0b90b'; ctx.textAlign = 'left'; ctx.font = 'bold 9px ui-monospace, monospace'
    ctx.fillText('MARK', xOf(0) + 3, 12)
    // legend
    ctx.fillStyle = pal.text; ctx.font = '9px ui-monospace, monospace'
    ctx.fillText('◀ long liqs (below)', 6, 14)
    ctx.textAlign = 'right'; ctx.fillText('short liqs (above) ▶', w - 8, 14)
  }, [liqMap, theme])

  const fundingNow = mark?.funding ?? null
  // 7d average = mean of the last 21 funding settlements (3/day × 7d)
  // from the history this panel already fetches. Filter non-finite rates
  // and divide by the SLICE length actually averaged.
  const fundingHist = (hist?.funding ?? []).filter((f) => isFinite(f.rate))
  const avg7Slice = fundingHist.slice(-21)
  const avg7 = avg7Slice.length ? avg7Slice.reduce((a, f) => a + f.rate, 0) / avg7Slice.length : null

  return (
    <div className="flex h-full flex-col min-h-0 overflow-y-auto" data-testid="panel-futures">
      <PanelHeader
        title="Futures"
        sub="Funding, open interest and liquidations from Binance USDT-M futures · liquidation map is an estimate"
        source="Binance futures"
        right={<><SourceBadge label="live streams" /><AsOf ts={hist?.asOf} /></>}
      />
      {err && (
        <div className="mx-3 mt-2 rounded border border-[#ea3943]/40 bg-[#ea3943]/10 px-3 py-2 text-[11px] text-muted-foreground">
          Futures history unavailable: {err}. Live funding / OI / liquidations keep streaming regardless.
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Mark price" value={fmtPrice(mark?.p, meta.tick)} sub={mark ? `index ${fmtPrice(mark.index, meta.tick)}` : undefined} />
        <StatCard label="Funding (8h)" value={fundingNow != null ? fmtPct(fundingNow * 100, 4) : '—'} tone={fundingNow != null ? (fundingNow >= 0 ? 'down' : 'up') : undefined} sub={fundingNow != null ? `annualised ≈ ${fmtPct(fundingNow * 3 * 365 * 100, 1)} · ${fundingNow >= 0 ? 'longs pay' : 'shorts pay'}` : undefined} />
        <StatCard label="Next funding in" value={mark?.nextFunding ? `${Math.max(0, Math.round((mark.nextFunding - now()) / 60000))}m` : '—'} sub={mark?.nextFunding ? fmtClock(mark.nextFunding) : undefined} />
        <StatCard label="Open interest" value={oi ? fmtCompact(oi.oi) : '—'} sub={oi ? `${fmtUsd(oi.oi * (mark?.p ?? 0))}` : undefined} />
        <StatCard label="Avg funding (7d)" value={avg7 != null ? fmtPct(avg7 * 100, 4) : 'n/a'} sub={avg7 != null ? `mean of last ${avg7Slice.length} settlements` : 'funding history unavailable from upstream'} />
        <StatCard label="Liqs (15m)" value={liqStats.count} sub={`L ${fmtUsd(liqStats.longs)} · S ${fmtUsd(liqStats.shorts)}`} />
      </div>

      <div className="grid gap-3 px-3 pb-3 xl:grid-cols-2">
        <div className="rounded-md border border-border/60">
          <div className="border-b border-border/60 px-3 py-1.5 text-[11px] font-medium">
            {oiFromLive ? 'Open interest (live-accumulated since connect, USD notional)' : 'Open interest (5m · last 15h, USD notional)'}
          </div>
          <div className="relative">
            <div ref={oiChartRef} className="h-[150px] w-full" />
            {oiSeries.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-[11px] text-muted-foreground">
                OI history unavailable from the upstream endpoint and no live OI samples collected yet — the live OI value above keeps updating.
              </div>
            )}
          </div>
        </div>
        <div className="rounded-md border border-border/60">
          <div className="border-b border-border/60 px-3 py-1.5 text-[11px] font-medium">Estimated liquidation map <SourceBadge label="estimate" tone="est" /></div>
          <canvas ref={liqMapRef} className="block" />
          <div className="px-3 py-1.5 text-[10px] text-muted-foreground">
            Estimated from the last 2h of 1m volume spread across 10×/25×/50×/100× leverage buckets (45/30/15/10% weights).
            Shows where leveraged longs/shorts would be liquidated relative to mark — magnitude, not exact orders.
          </div>
        </div>
      </div>

      <div className="px-3 pb-3">
        <div className="rounded-md border border-border/60">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 text-[11px] font-medium">
            Liquidation feed (real forceOrder stream{liqSort.key === 't' && liqSort.dir === -1 ? ', newest first' : ', sorted'}) <SourceBadge label="live" />
          </div>
          <div className="max-h-56 overflow-y-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="sticky top-0 bg-muted text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-1 font-medium">
                    <button className="inline-flex items-center gap-0.5 hover:text-foreground" aria-label="Sort liquidations by time"
                      onClick={() => setLiqSort(s => s.key === 't' ? { key: 't', dir: s.dir === 1 ? -1 : 1 } : { key: 't', dir: -1 })}>
                      Time (UTC)
                      <ArrowUpDown className={cn('size-3', liqSort.key === 't' ? 'text-[#4da3ff]' : 'text-muted-foreground/50')} />
                    </button>
                  </th>
                  <th className="px-2 py-1 font-medium">Liquidated</th>
                  {([['p', 'Price'], ['q', 'Qty'], ['notional', 'Notional']] as const).map(([key, label]) => (
                    <th key={key} className={cn('py-1 font-medium text-right', key === 'notional' ? 'px-3' : 'px-2')}>
                      <button
                        className="inline-flex items-center gap-0.5 hover:text-foreground"
                        aria-label={`Sort liquidations by ${label}`}
                        onClick={() => setLiqSort(s => s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: -1 })}
                      >
                        {label}
                        <ArrowUpDown className={cn('size-3', liqSort.key === key ? 'text-[#4da3ff]' : 'text-muted-foreground/50')} />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {liqs.map((l, i) => (
                  <tr key={`${l.t}-${i}`} className="border-t border-border/40">
                    <td className="px-3 py-1 text-muted-foreground">{fmtTime(l.t)}</td>
                    <td className={cn('px-2 py-1 font-semibold', l.side === 'SELL' ? 'text-[#ea3943]' : 'text-[#16c784]')}>{l.side === 'SELL' ? 'LONG' : 'SHORT'}</td>
                    <td className="px-2 py-1 text-right">{fmtPrice(l.p, meta.tick)}</td>
                    <td className="px-2 py-1 text-right">{fmtQty(l.q)}</td>
                    <td className="px-3 py-1 text-right">{fmtUsd(l.p * l.q)}</td>
                  </tr>
                ))}
                {liqs.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-5 text-center text-muted-foreground">
                    No liquidation prints received on {symbol} yet — either no liquidations occurred since the stream connected, or the exchange feed is unavailable from this network. Funding, OI and the map above keep updating regardless.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
