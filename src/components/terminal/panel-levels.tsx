'use client'

/**
 * Levels — bought $, sold $ and trade counts at every price level.
 * Aggregates the live stream's recorded spot executions into price bins
 * (same bin width the Whales profile uses) over a selectable window, and
 * marks the 4h volume-profile POC / VAH / VAL plus live book walls on the
 * same grid. Everything is measured from the stream — no invented levels.
 */

import { useMemo, useState } from 'react'
import { ArrowUpDown, Layers } from 'lucide-react'
import { useTerminal } from '@/lib/terminal/store'
import { getStream } from '@/lib/terminal/stream-client'
import { usePoll, useNow } from '@/lib/terminal/hooks'
import { metaFor } from '@/lib/terminal/constants'
import { levels } from '@/lib/terminal/analytics'
import { liveMid } from '@/lib/terminal/shared-metrics'
import { fmtCompact, fmtPrice } from '@/lib/terminal/format'
import { PanelHeader, StatCard, FreshnessBadge, PanelSkeleton } from './panel-kit'
import { cn } from '@/lib/utils'

const WINDOWS = [
  { label: '15m', ms: 900_000 },
  { label: '1h', ms: 3_600_000 },
  { label: '4h', ms: 14_400_000 },
  { label: 'All', ms: Infinity },
]

interface Row {
  price: number
  buy: number
  sell: number
  buyCount: number
  sellCount: number
}

type SortKey = 'price' | 'buy' | 'sell' | 'net' | 'txns' | 'total'

export default function LevelsPanel() {
  const { symbol } = useTerminal()
  const meta = metaFor(symbol)
  const [win, setWin] = useState(3_600_000)
  const [sortKey, setSortKey] = useState<SortKey>('net')
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const nowMs = useNow(1000)
  const beat = usePoll(() => getStream().lastMsgAt, 1000)

  const data = usePoll(() => {
    const st = getStream()
    const cutoff = win === Infinity ? 0 : Date.now() - win
    const bins = new Map<number, Row>()
    let trades = 0
    for (const t of st.trades) {
      if (t.t < cutoff) continue
      const price = Math.round(t.p / meta.bin) * meta.bin
      const row = bins.get(price) ?? { price, buy: 0, sell: 0, buyCount: 0, sellCount: 0 }
      const usd = t.p * t.q
      if (t.m) { row.sell += usd; row.sellCount++ } else { row.buy += usd; row.buyCount++ }
      bins.set(price, row)
      trades++
    }
    return {
      rows: [...bins.values()],
      trades,
      lv: levels(),
      mid: liveMid(),
      walls: st.walls,
    }
  }, 1000)

  const rows = useMemo(() => {
    const val: Record<SortKey, (r: Row) => number> = {
      price: (r) => r.price, buy: (r) => r.buy, sell: (r) => r.sell,
      net: (r) => r.buy - r.sell, txns: (r) => r.buyCount + r.sellCount, total: (r) => r.buy + r.sell,
    }
    return [...(data?.rows ?? [])].sort((a, b) => (val[sortKey](a) - val[sortKey](b)) * sortDir)
  }, [data, sortKey, sortDir])

  const totals = useMemo(() => {
    let buy = 0, sell = 0, txns = 0
    for (const r of data?.rows ?? []) { buy += r.buy; sell += r.sell; txns += r.buyCount + r.sellCount }
    return { buy, sell, txns }
  }, [data])

  const maxTotal = Math.max(1, ...rows.map(r => r.buy + r.sell))
  const wallAt = (price: number, side: 'bid' | 'ask') =>
    (data?.walls ?? []).filter(w => w.side === side && Math.abs(w.p - price) <= meta.bin / 2).reduce((n, w) => n + w.q, 0)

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

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="panel-levels">
      <PanelHeader
        title="Levels — flow at every price"
        sub={`Bought $, sold $ and trade counts per price bin (${meta.label} · live stream executions)`}
        source="stream trades + 4h volume profile"
        right={<FreshnessBadge lastMsgAt={beat} nowMs={nowMs} />}
      />

      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 xl:grid-cols-6">
        <StatCard label="Mid price" value={data?.mid ? fmtPrice(data.mid, meta.tick) : '—'} />
        <StatCard label="POC (4h)" value={fmtPrice(data?.lv.poc, meta.tick)} sub="highest-volume price" />
        <StatCard label="Value area" value={`${fmtPrice(data?.lv.val, meta.tick)} – ${fmtPrice(data?.lv.vah, meta.tick)}`} sub="70% of 4h volume" />
        <StatCard label="Bought (window)" value={fmtCompact(totals.buy, '$')} tone="up" />
        <StatCard label="Sold (window)" value={fmtCompact(totals.sell, '$')} tone="down" />
        <StatCard label="Executions" value={totals.txns.toLocaleString()} sub={`${rows.length} price bins`} />
      </div>

      <div className="flex items-center gap-2 px-3 pb-2">
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Window</span>
        <div className="inline-flex rounded-md border border-border bg-muted/60 p-0.5" role="group" aria-label="Levels window">
          {WINDOWS.map(w => (
            <button key={w.label} type="button" aria-pressed={win === w.ms} onClick={() => setWin(w.ms)}
              className={cn('min-h-7 rounded px-2 text-[11px] transition-colors', win === w.ms ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {w.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-muted-foreground">Rows are price bins of {fmtPrice(meta.bin, meta.tick)} · wall column = live resting size at that bin</span>
      </div>

      <div className="px-3 pb-3">
        <div className="rounded-xl border border-border/60 bg-card shadow-sm">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-[11px] font-medium">
            <Layers size={13} className="text-[#4da3ff]" />
            Price levels · exact traded values
          </div>
          {!data || data.trades === 0 ? (
            <PanelSkeleton rows={2} label="Waiting for stream executions to bin into price levels" />
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full min-w-[680px] text-right font-mono text-[11px]" aria-label="Bought and sold dollars per price level">
                <thead className="sticky top-0 z-10 bg-muted text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {sortHeader('price', 'Price')}
                    {sortHeader('buy', 'Bought $')}
                    {sortHeader('sell', 'Sold $')}
                    {sortHeader('net', 'Net $')}
                    {sortHeader('txns', 'Txns (buy/sell)')}
                    {sortHeader('total', 'Total $')}
                    <th className="px-2 py-1.5 font-medium">Split</th>
                    <th className="px-2 py-1.5 font-medium">Wall</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 120).map(r => {
                    const net = r.buy - r.sell
                    const totalUsd = r.buy + r.sell
                    const buyPct = totalUsd > 0 ? (r.buy / totalUsd) * 100 : 50
                    const isPoc = data?.lv.poc != null && Math.abs(r.price - data.lv.poc) <= meta.bin / 2
                    const isMid = data?.mid != null && Math.abs(r.price - data.mid) <= meta.bin / 2
                    const bidWall = wallAt(r.price, 'bid'), askWall = wallAt(r.price, 'ask')
                    return (
                      <tr key={r.price} className={cn('border-t border-border/40 hover:bg-muted/40', isMid && 'bg-[#4da3ff]/10')}>
                        <td className="px-2 py-1">
                          {fmtPrice(r.price, meta.tick)}
                          {isPoc && <span className="ml-1.5 rounded bg-[#f0b90b]/15 px-1 py-px text-[9px] font-bold text-[#f0b90b]">POC</span>}
                          {isMid && <span className="ml-1.5 rounded bg-[#4da3ff]/15 px-1 py-px text-[9px] font-bold text-[#4da3ff]">MID</span>}
                        </td>
                        <td className="px-2 py-1 text-[#16c784]">{fmtCompact(r.buy, '$')}</td>
                        <td className="px-2 py-1 text-[#ea3943]">{fmtCompact(r.sell, '$')}</td>
                        <td className={cn('px-2 py-1', net >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]')}>{fmtCompact(net, '$')}</td>
                        <td className="px-2 py-1 text-muted-foreground">{r.buyCount + r.sellCount} <span className="text-[10px]">({r.buyCount}/{r.sellCount})</span></td>
                        <td className="px-2 py-1">{fmtCompact(totalUsd, '$')}</td>
                        <td className="w-36 px-2 py-1">
                          <div className="flex h-2 overflow-hidden rounded-full bg-muted" title={`${buyPct.toFixed(0)}% bought`}>
                            <div className="bg-[#16c784]" style={{ width: `${buyPct}%` }} />
                            <div className="flex-1 bg-[#ea3943]" />
                          </div>
                        </td>
                        <td className="px-2 py-1 text-muted-foreground">
                          {bidWall > 0 && <span className="text-[#16c784]">bid {fmtCompact(bidWall, '$')}</span>}
                          {askWall > 0 && <span className="text-[#ea3943]"> ask {fmtCompact(askWall, '$')}</span>}
                          {!bidWall && !askWall && '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="border-t border-border/60 px-3 py-2 text-[10px] text-muted-foreground">
            Bar width scales with total traded $ (largest bin = full row share) · bins with the most one-sided flow sit at the top when sorted by Net $.
            <span className="ml-2 inline-block h-1.5 rounded bg-[#16c784]" style={{ width: `${(totals.buy / Math.max(1, totals.buy + totals.sell)) * 60}px` }} /> bought share of window
          </div>
        </div>
      </div>
    </div>
  )
}
