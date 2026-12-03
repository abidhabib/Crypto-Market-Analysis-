'use client'

/**
 * Buy/Sell — aggressive buyers vs sellers, in dollars and trade counts.
 * Windows are computed from the stream's recorded spot executions; the
 * session CVD row comes from the shared append-only USD CVD series (the
 * same series the Footprint and Insights panels read), so every panel
 * agrees on the number. Largest single prints are exact stream trades.
 */

import { useMemo } from 'react'
import { ArrowDownUp } from 'lucide-react'
import { useTerminal } from '@/lib/terminal/store'
import { getStream } from '@/lib/terminal/stream-client'
import { usePoll, useNow } from '@/lib/terminal/hooks'
import { metaFor } from '@/lib/terminal/constants'
import { sharedCvd } from '@/lib/terminal/shared-metrics'
import { fmtCompact, fmtPrice, fmtTime } from '@/lib/terminal/format'
import { PanelHeader, StatCard, Meter, FreshnessBadge, PanelSkeleton } from './panel-kit'
import { cn } from '@/lib/utils'
import type { Trade } from '@/lib/terminal/types'

const WINDOWS = [
  { label: '1m', ms: 60_000 },
  { label: '5m', ms: 300_000 },
  { label: '15m', ms: 900_000 },
  { label: '1h', ms: 3_600_000 },
]

interface Agg { buy: number; sell: number; buyCount: number; sellCount: number }

const empty = (): Agg => ({ buy: 0, sell: 0, buyCount: 0, sellCount: 0 })

function aggregate(trades: readonly Trade[], cutoff: number): Agg {
  const a = empty()
  for (const t of trades) {
    if (t.t < cutoff) continue
    const usd = t.p * t.q
    if (t.m) { a.sell += usd; a.sellCount++ } else { a.buy += usd; a.buyCount++ }
  }
  return a
}

export default function BuySellPanel() {
  const { symbol } = useTerminal()
  const meta = metaFor(symbol)
  const nowMs = useNow(1000)
  const beat = usePoll(() => getStream().lastMsgAt, 1000)

  const data = usePoll(() => {
    const st = getStream()
    const trades = st.trades
    const now = Date.now()
    const windows = WINDOWS.map(w => ({ ...w, agg: aggregate(trades, now - w.ms) }))
    const cvd = sharedCvd()
    const recent = trades.filter(t => t.t >= now - 900_000)
    const topBuys = recent.filter(t => !t.m).sort((a, b) => b.p * b.q - a.p * a.q).slice(0, 5)
    const topSells = recent.filter(t => t.m).sort((a, b) => b.p * b.q - a.p * a.q).slice(0, 5)
    return { windows, cvd, topBuys, topSells, total: trades.length }
  }, 1000)

  const session = useMemo(() => data?.windows[3]?.agg ?? empty(), [data])

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="panel-buysell">
      <PanelHeader
        title="Buy/Sell — aggressive flow balance"
        sub={`Taker buys vs taker sells in dollars and counts (${meta.label} · live stream executions)`}
        source="stream trades + shared CVD"
        right={<FreshnessBadge lastMsgAt={beat} nowMs={nowMs} />}
      />

      {!data || data.total === 0 ? (
        <PanelSkeleton rows={3} label="Waiting for stream executions — buy/sell balance appears with the first prints" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
            <StatCard label="Session CVD (USD)" value={data.cvd ? fmtCompact(data.cvd.session, '$') : '—'} tone={(data.cvd?.session ?? 0) >= 0 ? 'up' : 'down'} sub={data.cvd ? `${data.cvd.trades.toLocaleString()} trades in series` : 'series warming up'} />
            <StatCard label="Bought · 1h" value={fmtCompact(session.buy, '$')} tone="up" sub={`${session.buyCount.toLocaleString()} trades`} />
            <StatCard label="Sold · 1h" value={fmtCompact(session.sell, '$')} tone="down" sub={`${session.sellCount.toLocaleString()} trades`} />
            <StatCard label="Net · 1h" value={fmtCompact(session.buy - session.sell, '$')} tone={session.buy - session.sell >= 0 ? 'up' : 'down'} sub="aggressive balance" />
          </div>

          <div className="grid gap-3 px-3 pb-3 xl:grid-cols-2">
            {data.windows.map(w => {
              const total = w.agg.buy + w.agg.sell
              const share = total > 0 ? w.agg.buy / total : 0.5
              return (
                <section key={w.label} className="rounded-xl border border-border/60 bg-card p-4 shadow-sm" aria-label={`Buy sell balance ${w.label}`}>
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Last {w.label}</span>
                    <span className={cn('font-mono text-sm font-bold', w.agg.buy - w.agg.sell >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]')}>
                      {fmtCompact(w.agg.buy - w.agg.sell, '$')} net
                    </span>
                  </div>
                  <div className="mt-3">
                    <Meter
                      label="Buyer share of $" value={(share * 2 - 1) * 100}
                      display={`${(share * 100).toFixed(1)}%`}
                      tone={share >= 0.55 ? 'up' : share <= 0.45 ? 'down' : 'neutral'}
                      note={`${fmtCompact(w.agg.buy, '$')} bought vs ${fmtCompact(w.agg.sell, '$')} sold`}
                    />
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="rounded-lg border border-border/50 bg-background/60 px-2.5 py-2">
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Buy trades</div>
                      <div className="mt-0.5 text-[#16c784]">{w.agg.buyCount.toLocaleString()}</div>
                    </div>
                    <div className="rounded-lg border border-border/50 bg-background/60 px-2.5 py-2">
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Sell trades</div>
                      <div className="mt-0.5 text-[#ea3943]">{w.agg.sellCount.toLocaleString()}</div>
                    </div>
                  </div>
                  <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="bg-[#16c784] transition-all duration-300" style={{ width: `${share * 100}%` }} />
                    <div className="flex-1 bg-[#ea3943]" />
                  </div>
                </section>
              )
            })}
          </div>

          <div className="grid gap-3 px-3 pb-3 xl:grid-cols-2">
            {([['Largest buys · 15m', data.topBuys, 'up'], ['Largest sells · 15m', data.topSells, 'down']] as const).map(([title, list, tone]) => (
              <section key={title} className="rounded-xl border border-border/60 bg-card p-4 shadow-sm" aria-label={title}>
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                  <ArrowDownUp size={13} className={tone === 'up' ? 'text-[#16c784]' : 'text-[#ea3943]'} /> {title}
                </div>
                {list.length ? (
                  <table className="mt-2 w-full text-right font-mono text-[11px]" aria-label={title}>
                    <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      <tr><th className="py-1 text-left font-medium">Time UTC</th><th className="py-1 font-medium">Price</th><th className="py-1 font-medium">Qty</th><th className="py-1 font-medium">Notional</th></tr>
                    </thead>
                    <tbody>
                      {list.map(t => (
                        <tr key={t.a} className="border-t border-border/40">
                          <td className="py-1 text-left text-muted-foreground">{fmtTime(t.t)}</td>
                          <td className="py-1">{fmtPrice(t.p, meta.tick)}</td>
                          <td className="py-1">{t.q.toLocaleString('en-US', { maximumFractionDigits: 8 })}</td>
                          <td className={cn('py-1', tone === 'up' ? 'text-[#16c784]' : 'text-[#ea3943]')}>{fmtCompact(t.p * t.q, '$')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="mt-2 text-xs text-muted-foreground">no prints in the last 15 minutes yet</p>}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
