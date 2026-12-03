'use client'

/**
 * Whales — large-execution board (FlowLens style).
 * Same recording and detection as before (useWhalesData backfill + live
 * stream, whaleAnalysis modes: print / sweep / aggressive / level), shown
 * as summary cards, a buyer/seller split, execution zones and a sortable
 * table of exact detected values instead of the old canvas bubble chart.
 * Every number is a measured Binance spot execution; grouping never
 * identifies an account.
 */

import { useMemo, useState } from 'react'
import { ArrowUpDown, CircleHelp, Link2, Link2Off, Pause, Play, RotateCcw, Waves } from 'lucide-react'
import { useTerminal } from '@/lib/terminal/store'
import { useNow } from '@/lib/terminal/hooks'
import { useWhalesData, type WhalesFeed } from '@/lib/terminal/use-whales-data'
import { metaFor } from '@/lib/terminal/constants'
import TimeframePicker from './timeframe-picker'
import { timeframeMs } from '@/lib/terminal/indicators'
import { fmtCompact, fmtPct, fmtPrice, fmtTime } from '@/lib/terminal/format'
import { cn } from '@/lib/utils'
import { PanelHeader, StatCard, Meter, FreshnessBadge, PanelSkeleton } from './panel-kit'
import { whaleAnalysis, whaleModes, recentWhaleTrades, type WhaleEvent, type WhaleMode } from '@/lib/terminal/whales-model'
import type { Candle, Trade } from '@/lib/terminal/types'

const control = 'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const field = 'rounded-md border border-border bg-card px-2 py-1.5 text-[11px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
const SPANS = [
  { label: '30m', ms: 1_800_000 },
  { label: '1h', ms: 3_600_000 },
  { label: '2h', ms: 7_200_000 },
  { label: '4h', ms: 14_400_000 },
  { label: '8h', ms: 28_800_000 },
]
const duration = (ms: number) => ms >= 3600000 ? `${(ms / 3600000).toFixed(1)}h` : ms >= 60000 ? `${Math.floor(ms / 60000)}m` : `${Math.max(0, Math.floor(ms / 1000))}s`

type SortKey = 't' | 'price' | 'buy' | 'sell' | 'net' | 'qty' | 'count' | 'levels'
interface FrozenWhales { feed: WhalesFeed; trades: Trade[]; candles: Candle[] }

export default function WhalesPanel() {
  const symbol = useTerminal(s => s.symbol)
  return <WhalesWorkspace key={symbol} symbol={symbol} />
}

function WhalesWorkspace({ symbol }: { symbol: string }) {
  const sharedTf = useTerminal(s => s.timeframe), setSharedTf = useTerminal(s => s.setTimeframe)
  const [ownTf, setOwnTf] = useState<string | null>(null)
  const timeframe = ownTf ?? sharedTf, tfMs = timeframeMs(timeframe)
  const recording = useWhalesData(symbol, timeframe)
  const [frozen, setFrozen] = useState<FrozenWhales | null>(null)
  const feed = frozen?.feed ?? recording.feed, trades = frozen?.trades ?? recording.trades
  const [mode, setMode] = useState<WhaleMode>('print'), [threshold, setThreshold] = useState<number | 'auto'>('auto')
  const [windowMs, setWindowMs] = useState(500), [minLevels, setMinLevels] = useState(2)
  const [span, setSpan] = useState(2 * 3600000)
  const [sortKey, setSortKey] = useState<SortKey>('t'), [sortDir, setSortDir] = useState<1 | -1>(-1)
  const nowMs = useNow(1000)
  const meta = metaFor(symbol, feed.mid ?? undefined)
  const end = feed.observedAt, start = end - span
  const analysis = useMemo(
    () => whaleAnalysis(trades, start, end, tfMs, { mode, threshold, step: meta.bin, windowMs: mode === 'level' ? Math.max(5000, windowMs) : windowMs, minLevels }),
    [trades, start, end, tfMs, mode, threshold, meta.bin, windowMs, minLevels],
  )
  const live = recentWhaleTrades(feed.status, feed.lastTradeReceivedAt, feed.clientObservedAt) && !frozen
  const coverage = analysis.first === null || analysis.last === null ? 0 : analysis.last - analysis.first
  const total = analysis.buy + analysis.sell
  const buyerShare = total > 0 ? analysis.buy / total : 0.5

  const sortedEvents = useMemo(() => {
    const val: Record<SortKey, (e: WhaleEvent) => number> = {
      t: (e) => e.t, price: (e) => e.price, buy: (e) => e.buy, sell: (e) => e.sell,
      net: (e) => e.buy - e.sell, qty: (e) => e.qty, count: (e) => e.count, levels: (e) => e.levels,
    }
    return [...analysis.events].sort((a, b) => (val[sortKey](a) - val[sortKey](b)) * sortDir)
  }, [analysis.events, sortKey, sortDir])

  const sortHeader = (key: SortKey, label: string) => (
    <th key={key} className="px-2 py-1.5 font-medium">
      <button
        className="inline-flex items-center gap-0.5 hover:text-foreground"
        aria-label={`Sort by ${label}`}
        onClick={() => { if (sortKey === key) setSortDir(d => (d === 1 ? -1 : 1)); else { setSortKey(key); setSortDir(-1) } }}
      >
        {label}
        <ArrowUpDown className={cn('size-3', sortKey === key ? 'text-[#4da3ff]' : 'text-muted-foreground/50')} />
      </button>
    </th>
  )

  const reset = () => { setMode('print'); setThreshold('auto'); setWindowMs(500); setMinLevels(2); setSpan(2 * 3600000); setFrozen(null) }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background text-foreground" data-testid="panel-whales"
      data-mode={mode} data-threshold={analysis.threshold} data-recorded-trades={analysis.observed.length}
      data-net={analysis.net} data-buy={analysis.buy} data-sell={analysis.sell}
      data-buy-average={analysis.buyVwap ?? ''} data-sell-average={analysis.sellVwap ?? ''}>
      <PanelHeader
        title="Whales — large executions"
        sub={`${meta.label} · Binance spot executions · green = buyer aggressor, red = seller aggressor`}
        source="Binance aggTrades"
        right={
          <>
            {frozen
              ? <span className="inline-flex items-center gap-1.5 rounded-full border border-[#f0b90b]/40 bg-[#f0b90b]/10 px-2 py-0.5 text-[10px] font-semibold text-[#f0b90b]">PAUSED SNAPSHOT</span>
              : <FreshnessBadge lastMsgAt={feed.lastMsgAt} nowMs={nowMs} />}
            <button type="button" aria-label={frozen ? 'Resume whale feed' : 'Pause whale feed'}
              onClick={() => { if (frozen) setFrozen(null); else setFrozen({ feed, trades: trades.slice(), candles: [] }) }}
              className={cn(control, frozen ? 'border-[#f0b90b]/40 text-[#f0b90b]' : 'border-border text-muted-foreground hover:text-foreground')}>
              {frozen ? <Play size={12} /> : <Pause size={12} />}{frozen ? 'Resume' : 'Pause'}
            </button>
          </>
        }
      />

      {/* controls */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border/60 px-3 py-2">
        <span className="hidden text-[10px] text-muted-foreground sm:inline">Detect</span>
        <div className="inline-flex rounded-md border border-border bg-muted/60 p-0.5" role="group" aria-label="Whale detection mode">
          {whaleModes.map(m => (
            <button type="button" key={m.id} title={m.help} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}
              className={cn('min-h-7 rounded px-2 text-[11px] transition-colors focus-visible:ring-2 focus-visible:ring-ring', mode === m.id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {m.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">Size ≥
          <select aria-label="Whale minimum notional" value={threshold} onChange={e => setThreshold(e.target.value === 'auto' ? 'auto' : Number(e.target.value))} className={field}>
            <option value="auto">Auto ({fmtCompact(analysis.threshold, '$')})</option>
            {[1000, 10000, 50000, 100000, 250000, 1000000, 5000000].map(n => <option key={n} value={n}>{fmtCompact(n, '$')}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">Window
          <select aria-label="Whale analysis window" value={span} onChange={e => setSpan(Number(e.target.value))} className={field}>
            {SPANS.map(s => <option key={s.ms} value={s.ms}>{s.label}</option>)}
          </select>
        </label>
        {(mode === 'sweep' || mode === 'aggressive' || mode === 'level') && (
          <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">Burst
            <select aria-label="Whale detection burst window" value={windowMs} onChange={e => setWindowMs(Number(e.target.value))} className={field}>
              {[250, 500, 1000, 5000, 15000, 60000].map(n => <option value={n} key={n}>{n < 1000 ? `${n}ms` : `${n / 1000}s`}{mode === 'level' && n < 5000 ? ' (level min 5s)' : ''}</option>)}
            </select>
          </label>
        )}
        {mode === 'sweep' && (
          <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">Levels ≥
            <select aria-label="Minimum swept levels" value={minLevels} onChange={e => setMinLevels(Number(e.target.value))} className={field}>
              {[2, 3, 5, 10].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        <TimeframePicker value={timeframe} label="Whale candle interval" onChange={(id) => { if (ownTf === null) setSharedTf(id as typeof sharedTf); else setOwnTf(id); setFrozen(null) }} />
        <button type="button" aria-label="Link whale timeframe" aria-pressed={ownTf === null}
          title={ownTf === null ? 'Linked to shared timeframe; click to use its own' : 'Independent timeframe; click to link'}
          onClick={() => { setOwnTf(ownTf === null ? timeframe : null); setFrozen(null) }}
          className={cn(control, 'border-transparent text-muted-foreground')}>
          {ownTf === null ? <Link2 size={13} /> : <Link2Off size={13} />}
        </button>
        <button type="button" onClick={reset} className={cn(control, 'border-transparent text-muted-foreground')} title="Reset whale display">
          <RotateCcw size={12} />Reset
        </button>
        <details className="relative">
          <summary aria-label="Whales methodology" className={cn(control, 'cursor-pointer list-none border-transparent text-muted-foreground')}><CircleHelp size={14} /></summary>
          <div className="absolute right-0 top-full z-40 mt-2 max-h-[65vh] w-[min(400px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-xs leading-relaxed shadow-2xl">
            <h2 className="font-semibold text-foreground">How to read whale flow</h2>
            <p className="text-muted-foreground">Every row comes from recorded Binance spot executions. Green = buyer aggressor, red = seller aggressor. {whaleModes.find(m => m.id === mode)?.help}</p>
            <p className="text-muted-foreground">Auto selects the top 0.5% of the current mode's candidate sizes in view, with a $1K floor. Averages are execution VWAP (dollars ÷ coin quantity). Zones are the largest traded price bins, not outstanding orders or support guarantees.</p>
            <p className="text-muted-foreground">History is bounded to 40,000 aggregate trades. Account identities, iceberg ownership and historical DOM pressure cannot be established from these executions.</p>
          </div>
        </details>
      </div>

      {/* summary cards */}
      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Whale buy $" value={fmtCompact(analysis.buy, '$')} tone="up" sub={`${analysis.events.filter(e => e.buy > 0).length} buy events`} />
        <StatCard label="Whale sell $" value={fmtCompact(analysis.sell, '$')} tone="down" sub={`${analysis.events.filter(e => e.sell > 0).length} sell events`} />
        <StatCard label="Net whale flow" value={`${analysis.net >= 0 ? '+' : ''}${fmtCompact(analysis.net, '$')}`} tone={analysis.net >= 0 ? 'up' : 'down'} sub={`price ${fmtPct(analysis.priceChange)} in window`} />
        <StatCard label="Detections" value={analysis.events.length.toLocaleString()} sub={`≥ ${fmtCompact(analysis.threshold, '$')} · ${mode} mode`} />
        <StatCard label="Buyer VWAP" value={analysis.buyVwap ? fmtPrice(analysis.buyVwap, meta.tick) : '—'} sub="execution-weighted" />
        <StatCard label="Seller VWAP" value={analysis.sellVwap ? fmtPrice(analysis.sellVwap, meta.tick) : '—'} sub="execution-weighted" />
      </div>

      <div className="grid gap-3 px-3 pb-3 xl:grid-cols-3">
        <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm">
          <Meter
            label="Whale buyer share" value={(buyerShare * 2 - 1) * 100}
            display={`${(buyerShare * 100).toFixed(0)}% buy`}
            tone={buyerShare >= 0.55 ? 'up' : buyerShare <= 0.45 ? 'down' : 'neutral'}
            note={`of ${fmtCompact(total, '$')} detected in the last ${SPANS.find(s => s.ms === span)?.label} · all recorded flow: ${fmtCompact(analysis.allBuy, '$')} buy vs ${fmtCompact(analysis.allSell, '$')} sell`}
          />
        </div>
        <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Top buy zones</div>
          {analysis.buyZones.length ? analysis.buyZones.map(z => (
            <div key={z.price} className="mt-2 flex items-baseline justify-between font-mono text-xs">
              <span>{fmtPrice(z.price, meta.tick)}</span>
              <span className="text-[#16c784]">{fmtCompact(z.buy, '$')}</span>
            </div>
          )) : <p className="mt-2 text-xs text-muted-foreground">no detected buy executions in window</p>}
          <div className="mt-3 text-[11px] uppercase tracking-wide text-muted-foreground">Top sell zones</div>
          {analysis.sellZones.length ? analysis.sellZones.map(z => (
            <div key={z.price} className="mt-2 flex items-baseline justify-between font-mono text-xs">
              <span>{fmtPrice(z.price, meta.tick)}</span>
              <span className="text-[#ea3943]">{fmtCompact(z.sell, '$')}</span>
            </div>
          )) : <p className="mt-2 text-xs text-muted-foreground">no detected sell executions in window</p>}
        </div>
        <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm text-[11px] leading-relaxed text-muted-foreground">
          <div className="text-[11px] uppercase tracking-wide">Coverage</div>
          <p className="mt-2">
            Recorded {analysis.observed.length.toLocaleString()} aggTrades · observed span {duration(coverage)} of {duration(span)} window.
            {analysis.gaps ? ` ${analysis.gaps} ID gaps · ${analysis.missingIds.toLocaleString()} missing IDs.` : analysis.observed.length ? ' No ID gaps within recorded trades.' : ''}
          </p>
          <p className="mt-1">
            {recording.history.loading
              ? <>Loading history · {recording.history.count.toLocaleString()} / 40K <button type="button" onClick={recording.stopHistory} className="underline underline-offset-2 hover:text-foreground">Stop backfill</button></>
              : <button type="button" onClick={recording.retryHistory} className="underline underline-offset-2 hover:text-foreground">{recording.history.error ? 'Retry history' : 'Refresh history'}</button>}
            {recording.history.error && <span className="text-[#f0b90b]"> · History incomplete — live recording continues</span>}
            {recording.candleError && <span className="text-[#f0b90b]"> · {recording.candleError}</span>}
          </p>
          <p className="mt-1">Measured exchange activity · wallet identity unavailable · {live ? 'live executions streaming' : frozen ? 'paused snapshot' : 'waiting for trades'}</p>
        </div>
      </div>

      {/* executions table */}
      <div className="px-3 pb-3">
        <div className="rounded-xl border border-border/60 bg-card shadow-sm">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-[11px] font-medium">
            <Waves size={13} className="text-[#16c784]" />
            Detected executions · exact values
            <span className="font-normal text-muted-foreground">({analysis.events.length.toLocaleString()} groups · up to 100 shown · totals include every group)</span>
          </div>
          {analysis.observed.length === 0 ? (
            <PanelSkeleton rows={2} label="Waiting for recorded market activity — candles do not create whale prints" />
          ) : (
            <div className="max-h-96 overflow-auto">
              <table className="w-full min-w-[720px] text-right font-mono text-[11px]" aria-label="Whale detected execution values">
                <thead className="sticky top-0 z-10 bg-muted text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {sortHeader('t', 'Time UTC')}
                    {sortHeader('price', 'Price / VWAP')}
                    {sortHeader('buy', 'Buy $')}
                    {sortHeader('sell', 'Sell $')}
                    {sortHeader('net', 'Net $')}
                    {sortHeader('qty', 'Coin qty')}
                    {sortHeader('count', 'Agg IDs')}
                    {sortHeader('levels', 'Levels')}
                  </tr>
                </thead>
                <tbody>
                  {sortedEvents.slice(0, 100).map(e => (
                    <tr key={e.id} className="border-t border-border/40 hover:bg-muted/40">
                      <td className="px-2 py-1 text-muted-foreground">{fmtTime(e.t)}</td>
                      <td className="px-2 py-1">{fmtPrice(e.price, meta.tick)}</td>
                      <td className="px-2 py-1 text-[#16c784]">{e.buy ? fmtCompact(e.buy, '$') : '—'}</td>
                      <td className="px-2 py-1 text-[#ea3943]">{e.sell ? fmtCompact(e.sell, '$') : '—'}</td>
                      <td className={cn('px-2 py-1', e.buy - e.sell >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]')}>{fmtCompact(e.buy - e.sell, '$')}</td>
                      <td className="px-2 py-1">{e.qty.toLocaleString('en-US', { maximumFractionDigits: 8 })}</td>
                      <td className="px-2 py-1" title={`First ${e.firstId} · last ${e.lastId}`}>{e.count}</td>
                      <td className="px-2 py-1">{e.levels}</td>
                    </tr>
                  ))}
                  {!analysis.events.length && (
                    <tr><td colSpan={8} className="px-3 py-5 text-center font-sans text-muted-foreground">No detections at this threshold in view. Lower Size ≥ or wait for recorded trades.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
