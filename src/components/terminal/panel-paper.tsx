'use client'

/**
 * Paper — practice spot trading against the live stream.
 *
 * A virtual $10,000 account persisted in this browser (localStorage).
 * Orders execute at the same live mid the top bar shows (bookTop mid,
 * ticker close as fallback) for the currently selected symbol, with a
 * 0.1% fee per execution. Spot rules only: no shorting, sells are
 * capped at the held quantity. Positions in other symbols are valued
 * at average entry until that symbol is selected and streaming live.
 */

import { useEffect, useMemo, useState } from 'react'
import { Wallet, Briefcase, History, RotateCcw } from 'lucide-react'
import { useTerminal } from '@/lib/terminal/store'
import { getStream } from '@/lib/terminal/stream-client'
import { usePoll, useNow } from '@/lib/terminal/hooks'
import { metaFor } from '@/lib/terminal/constants'
import { fmtClock, fmtNum, fmtPct, fmtPrice, fmtQty, fmtSigned } from '@/lib/terminal/format'
import {
  loadPaperState, savePaperState, subscribePaperChanges, freshPaperState, paperBuy, paperSellUsd, paperSellQty,
  PAPER_FEE_RATE, type PaperState,
} from '@/lib/terminal/paper'
import { PanelHeader, StatCard, FreshnessBadge } from './panel-kit'
import { cn } from '@/lib/utils'

const usd = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : `$${fmtNum(v, 2)}`)
const round2 = (v: number) => Math.round(v * 100) / 100

export default function PaperPanel() {
  const { symbol, setSymbol } = useTerminal()
  const meta = metaFor(symbol)
  const nowMs = useNow(1000)

  const [acct, setAcct] = useState<PaperState | null>(null)
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmingReset, setConfirmingReset] = useState(false)

  // Load, then stay in sync with trades made elsewhere (the persistent
  // paper strip, another browser tab) via the paper change events.
  useEffect(() => {
    setAcct(loadPaperState())
    return subscribePaperChanges(() => setAcct(loadPaperState()))
  }, [])

  // Same live-price source as the top bar: bookTop mid, ticker close fallback.
  const feed = usePoll(() => {
    const s = getStream()
    return { status: s.status, streamSymbol: s.symbol, bookTop: s.bookTop, tickerC: s.ticker?.c ?? null, lastMsgAt: s.lastMsgAt }
  }, 400)
  const mid = feed.bookTop ? (feed.bookTop.b + feed.bookTop.a) / 2 : feed.tickerC
  const live = feed.status === 'live' && feed.streamSymbol === symbol && mid != null && mid > 0

  const update = (next: PaperState) => { setAcct(next); savePaperState(next) }

  const held = acct?.positions[symbol] ?? null
  const parsed = parseFloat(amount)
  const amountOk = isFinite(parsed) && parsed > 0
  const approxQty = live && amountOk ? parsed / (mid as number) : null
  const estFee = amountOk ? parsed * PAPER_FEE_RATE : null

  const summary = useMemo(() => {
    if (!acct) return null
    let positionsValue = 0
    let unrealized = 0
    for (const p of Object.values(acct.positions)) {
      const px = p.symbol === symbol && mid != null && mid > 0 ? mid : p.avgEntry
      positionsValue += p.qty * px
      unrealized += (px - p.avgEntry) * p.qty
    }
    return { positionsValue, unrealized, equity: acct.cash + positionsValue }
  }, [acct, symbol, mid])

  const fail = (msg: string) => { setError(msg); setNotice(null) }
  const done = (msg: string) => { setError(null); setNotice(msg) }

  const onBuy = () => {
    if (!acct) return
    if (!live) return fail(`Waiting for live price — trading unlocks when the stream is live for ${meta.label}.`)
    const r = paperBuy(acct, symbol, parsed, mid as number)
    if (!r.ok) return fail(r.error)
    update(r.state)
    done(`Bought ${fmtQty(r.trade.qty)} ${meta.label.replace('/USDT', '')} @ ${fmtPrice(r.trade.price, meta.tick)} · fee ${usd(r.trade.fee)}`)
  }

  const onSell = () => {
    if (!acct) return
    if (!live) return fail(`Waiting for live price — trading unlocks when the stream is live for ${meta.label}.`)
    if (!held) return fail(`No ${meta.label} position to sell.`)
    const r = paperSellUsd(acct, symbol, parsed, mid as number)
    if (!r.ok) return fail(r.error)
    update(r.state)
    done(`Sold ${fmtQty(r.trade.qty)} ${meta.label.replace('/USDT', '')} @ ${fmtPrice(r.trade.price, meta.tick)} · realized ${usd(r.trade.realized ?? 0)}`)
  }

  const onClose = (posSymbol: string) => {
    if (!acct) return
    const pos = acct.positions[posSymbol]
    if (!pos) return
    if (posSymbol !== symbol || !live) return fail(`Select ${metaFor(posSymbol).label} and wait for its live price to close that position.`)
    const r = paperSellQty(acct, posSymbol, pos.qty, mid as number)
    if (!r.ok) return fail(r.error)
    update(r.state)
    done(`Closed ${posSymbol.replace('USDT', '')} · realized ${usd(r.trade.realized ?? 0)}`)
  }

  const onReset = () => {
    update(freshPaperState())
    setConfirmingReset(false)
    setAmount('')
    done('Account reset to $10,000. Positions and history cleared.')
  }

  const chip = (pct: number) => {
    if (!acct) return
    const base = pct === 100 ? acct.cash / (1 + PAPER_FEE_RATE) : acct.cash * (pct / 100)
    setAmount(String(round2(base)))
    setError(null)
  }

  const positions = acct ? Object.values(acct.positions).sort((a, b) => a.symbol.localeCompare(b.symbol)) : []
  const history = acct ? [...acct.trades].reverse().slice(0, 100) : []

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="panel-paper">
      <PanelHeader
        title="Paper trading — practice account"
        sub={`Virtual $10,000 · spot only, no shorting · ${(PAPER_FEE_RATE * 100).toFixed(1)}% fee per execution · saved in this browser`}
        source="live stream mid · local only"
        right={
          <>
            <FreshnessBadge lastMsgAt={feed.lastMsgAt} nowMs={nowMs} />
            {confirmingReset ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">Reset account?</span>
                <button onClick={onReset} className="rounded-md border border-[#ea3943]/50 bg-[#ea3943]/10 px-2 py-1 text-[11px] font-semibold text-[#ea3943] hover:bg-[#ea3943]/20">Confirm</button>
                <button onClick={() => setConfirmingReset(false)} className="rounded-md border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted">Cancel</button>
              </span>
            ) : (
              <button
                onClick={() => setConfirmingReset(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title="Restore $10,000 and clear positions and history"
              >
                <RotateCcw size={12} /> Reset
              </button>
            )}
          </>
        }
      />

      {!acct || !summary ? (
        <div className="p-3 text-xs text-muted-foreground" role="status">Loading your paper account…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-5">
            <StatCard label="Cash" value={usd(acct.cash)} sub="available to trade" />
            <StatCard label="Equity" value={usd(summary.equity)} sub="cash + positions" />
            <StatCard label="Positions value" value={usd(summary.positionsValue)} sub={`unrealized ${fmtSigned(summary.unrealized, 2)}`} tone={summary.unrealized > 0 ? 'up' : summary.unrealized < 0 ? 'down' : 'neutral'} />
            <StatCard label="Realized PnL" value={usd(acct.realizedPnl)} tone={acct.realizedPnl > 0 ? 'up' : acct.realizedPnl < 0 ? 'down' : 'neutral'} sub="booked on sells, net of fees" />
            <StatCard label="Fees paid" value={usd(acct.totalFees)} sub={`${(PAPER_FEE_RATE * 100).toFixed(1)}% per execution`} />
          </div>

          <div className="grid gap-3 px-3 pb-3 xl:grid-cols-[380px_1fr]">
            <section className="rounded-xl border border-border/60 bg-card p-4 shadow-sm" aria-label="Order ticket">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                <Wallet size={13} /> Market order · {meta.label}
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-mono text-lg font-bold tabular-nums">{live ? fmtPrice(mid, meta.tick) : '—'}</span>
                <span className={cn('text-[10px] font-semibold uppercase tracking-wide', live ? 'text-[#16c784]' : 'text-[#f0b90b]')}>
                  {live ? 'live mid' : feed.status}
                </span>
              </div>

              <label className="mt-3 block text-[10px] uppercase tracking-wide text-muted-foreground" htmlFor="paper-amount">Amount (USD)</label>
              <input
                id="paper-amount"
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setError(null) }}
                inputMode="decimal"
                placeholder="0.00"
                className="mt-1 w-full rounded-md border border-border bg-background px-2.5 py-2 font-mono text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <div className="mt-1.5 flex gap-1.5">
                {[10, 25, 50, 100].map((p) => (
                  <button key={p} onClick={() => chip(p)} className="rounded border border-border/60 bg-muted/50 px-2 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground">
                    {p}% cash
                  </button>
                ))}
              </div>
              <div className="mt-2 space-y-0.5 font-mono text-[11px] text-muted-foreground">
                <div>≈ qty {approxQty != null ? <span className="text-foreground">{fmtQty(approxQty)} {meta.label.replace('/USDT', '')}</span> : '—'}</div>
                <div>est. fee {estFee != null ? <span className="text-foreground">{usd(estFee)}</span> : '—'}</div>
                {held && <div>holding <span className="text-foreground">{fmtQty(held.qty)} @ {fmtPrice(held.avgEntry, meta.tick)}</span></div>}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  onClick={onBuy}
                  disabled={!live}
                  className="rounded-md bg-[#16c784] px-3 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Buy
                </button>
                <button
                  onClick={onSell}
                  disabled={!live || !held}
                  className="rounded-md bg-[#ea3943] px-3 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Sell
                </button>
              </div>

              {!live && (
                <p className="mt-2 text-[11px] leading-snug text-[#f0b90b]" role="status">
                  Waiting for live price — trading unlocks when the stream is live for {meta.label}.
                </p>
              )}
              {error && <p className="mt-2 text-[11px] leading-snug text-[#ea3943]" role="alert">{error}</p>}
              {notice && <p className="mt-2 text-[11px] leading-snug text-[#16c784]" role="status">{notice}</p>}
              <p className="mt-3 text-[10px] leading-snug text-muted-foreground">
                Practice only — no real orders are placed. Buys charge the fee on top of the amount; sells deduct it from the proceeds.
              </p>
            </section>

            <section className="rounded-xl border border-border/60 bg-card p-4 shadow-sm" aria-label="Open positions">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                <Briefcase size={13} /> Open positions
              </div>
              {positions.length ? (
                <table className="mt-2 w-full text-right font-mono text-[11px]" aria-label="Open positions">
                  <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-1 text-left font-medium">Symbol</th>
                      <th className="py-1 font-medium">Qty</th>
                      <th className="py-1 font-medium">Avg entry</th>
                      <th className="py-1 font-medium">Live price</th>
                      <th className="py-1 font-medium">Value</th>
                      <th className="py-1 font-medium">Unreal. PnL</th>
                      <th className="py-1 font-medium">PnL %</th>
                      <th className="py-1 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => {
                      const pm = metaFor(p.symbol)
                      const isCurrent = p.symbol === symbol
                      const px = isCurrent && mid != null && mid > 0 ? mid : null
                      const value = p.qty * (px ?? p.avgEntry)
                      const upl = px != null ? (px - p.avgEntry) * p.qty : null
                      const uplPct = px != null && p.avgEntry > 0 ? ((px - p.avgEntry) / p.avgEntry) * 100 : null
                      return (
                        <tr key={p.symbol} className="border-t border-border/40">
                          <td className="py-1.5 text-left">
                            <button onClick={() => setSymbol(p.symbol)} className="font-semibold text-foreground hover:text-[#4da3ff]" title={`Switch to ${pm.label}`}>
                              {pm.label}
                            </button>
                          </td>
                          <td className="py-1.5">{fmtQty(p.qty)}</td>
                          <td className="py-1.5">{fmtPrice(p.avgEntry, pm.tick)}</td>
                          <td className="py-1.5">{px != null ? fmtPrice(px, pm.tick) : '—'}</td>
                          <td className="py-1.5">{usd(value)}</td>
                          <td className={cn('py-1.5', upl != null && upl > 0 && 'text-[#16c784]', upl != null && upl < 0 && 'text-[#ea3943]')}>
                            {upl != null ? fmtSigned(upl, 2) : '—'}
                          </td>
                          <td className={cn('py-1.5', uplPct != null && uplPct > 0 && 'text-[#16c784]', uplPct != null && uplPct < 0 && 'text-[#ea3943]')}>
                            {uplPct != null ? fmtPct(uplPct) : '—'}
                          </td>
                          <td className="py-1.5">
                            <button
                              onClick={() => onClose(p.symbol)}
                              disabled={!isCurrent || !live}
                              className="rounded border border-[#ea3943]/50 bg-[#ea3943]/10 px-2 py-0.5 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943]/20 disabled:cursor-not-allowed disabled:opacity-40"
                              title={isCurrent ? 'Market-sell the whole position' : `Select ${pm.label} to close at its live price`}
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">No open positions — your fills will appear here.</p>
              )}
              <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
                Positions in other symbols are valued at average entry until you select that symbol and its live price streams in.
              </p>
            </section>
          </div>

          <section className="mx-3 mb-3 rounded-xl border border-border/60 bg-card p-4 shadow-sm" aria-label="Trade history">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
              <History size={13} /> Trade history
            </div>
            {history.length ? (
              <table className="mt-2 w-full text-right font-mono text-[11px]" aria-label="Trade history">
                <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-1 text-left font-medium">Time UTC</th>
                    <th className="py-1 text-left font-medium">Side</th>
                    <th className="py-1 text-left font-medium">Symbol</th>
                    <th className="py-1 font-medium">Qty</th>
                    <th className="py-1 font-medium">Price</th>
                    <th className="py-1 font-medium">Fee</th>
                    <th className="py-1 font-medium">Realized PnL</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((t) => {
                    const tm = metaFor(t.symbol)
                    return (
                      <tr key={t.id} className="border-t border-border/40">
                        <td className="py-1 text-left text-muted-foreground">{fmtClock(t.t)}</td>
                        <td className={cn('py-1 text-left font-semibold', t.side === 'buy' ? 'text-[#16c784]' : 'text-[#ea3943]')}>
                          {t.side.toUpperCase()}
                        </td>
                        <td className="py-1 text-left">{tm.label}</td>
                        <td className="py-1">{fmtQty(t.qty)}</td>
                        <td className="py-1">{fmtPrice(t.price, tm.tick)}</td>
                        <td className="py-1">{usd(t.fee)}</td>
                        <td className={cn('py-1', t.realized != null && t.realized > 0 && 'text-[#16c784]', t.realized != null && t.realized < 0 && 'text-[#ea3943]')}>
                          {t.realized != null ? fmtSigned(t.realized, 2) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">No trades yet — place your first paper order above.</p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
