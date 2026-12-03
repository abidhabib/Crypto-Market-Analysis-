'use client'

/**
 * PaperStrip — persistent paper-account bar pinned above the panel
 * area on every tab, like the account strip in a real trading app.
 *
 * Shows cash, equity, total unrealized PnL and the open-position
 * count, plus the position in the currently selected symbol with a
 * one-click Close at the live mid. Valuation mirrors the Paper panel
 * exactly: the selected symbol is valued at the live stream mid
 * (bookTop mid, ticker close fallback); other positions are valued at
 * average entry. Trades executed here or in the Paper panel stay in
 * sync through the change events in paper.ts — no reload needed.
 */

import { useEffect, useState } from 'react'
import { Wallet, X } from 'lucide-react'
import { useTerminal } from '@/lib/terminal/store'
import { getStream } from '@/lib/terminal/stream-client'
import { usePoll } from '@/lib/terminal/hooks'
import { metaFor } from '@/lib/terminal/constants'
import { fmtNum, fmtPct, fmtPrice, fmtQty, fmtSigned } from '@/lib/terminal/format'
import {
  loadPaperState, savePaperState, subscribePaperChanges, paperHasTraded, paperSellQty,
  type PaperState,
} from '@/lib/terminal/paper'
import { cn } from '@/lib/utils'

const usd = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : `$${fmtNum(v, 2)}`)

export default function PaperStrip() {
  const { symbol, setTab } = useTerminal()
  const meta = metaFor(symbol)

  const [acct, setAcct] = useState<PaperState | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    setAcct(loadPaperState())
    return subscribePaperChanges(() => setAcct(loadPaperState()))
  }, [])

  // Same live-price source as the top bar and Paper panel.
  const feed = usePoll(() => {
    const s = getStream()
    return { status: s.status, streamSymbol: s.symbol, bookTop: s.bookTop, tickerC: s.ticker?.c ?? null }
  }, 400)
  const mid = feed.bookTop ? (feed.bookTop.b + feed.bookTop.a) / 2 : feed.tickerC
  const live = feed.status === 'live' && feed.streamSymbol === symbol && mid != null && mid > 0

  const goPaper = () => setTab('paper')

  if (!acct) {
    return (
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/60 bg-card px-3 font-mono text-[10px] text-muted-foreground" aria-label="Paper account">
        <Wallet size={12} aria-hidden="true" /> Paper account…
      </div>
    )
  }

  // Untouched account: compact invite instead of a wall of zeros.
  if (!paperHasTraded(acct)) {
    return (
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/60 bg-card px-3 font-mono text-[10px]" aria-label="Paper account">
        <button
          onClick={goPaper}
          className="inline-flex min-w-0 items-center gap-2 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          title="Open the Paper tab"
        >
          <Wallet size={12} className="shrink-0 text-[#4da3ff]" aria-hidden="true" />
          <span className="truncate">
            <span className="font-semibold uppercase tracking-wide text-foreground">Paper</span>
            {' · '}$10,000 paper account — start practicing
          </span>
          <span className="shrink-0 rounded border border-[#4da3ff]/50 bg-[#4da3ff]/10 px-1.5 py-px font-semibold text-[#4da3ff]">Open</span>
        </button>
      </div>
    )
  }

  // Totals valued exactly like the Paper panel, so the two always agree.
  let positionsValue = 0
  let unrealized = 0
  for (const p of Object.values(acct.positions)) {
    const px = p.symbol === symbol && mid != null && mid > 0 ? mid : p.avgEntry
    positionsValue += p.qty * px
    unrealized += (px - p.avgEntry) * p.qty
  }
  const equity = acct.cash + positionsValue
  const positionCount = Object.keys(acct.positions).length

  const held = acct.positions[symbol] ?? null
  const heldUpl = held && mid != null && mid > 0 ? (mid - held.avgEntry) * held.qty : null
  const heldUplPct = held && mid != null && mid > 0 && held.avgEntry > 0 ? ((mid - held.avgEntry) / held.avgEntry) * 100 : null

  const onClose = () => {
    if (!held) return
    if (!live) { setNote(`Waiting for live ${meta.label} price to close.`); return }
    const r = paperSellQty(acct, symbol, held.qty, mid as number)
    if (!r.ok) { setNote(r.error); return }
    savePaperState(r.state)
    setAcct(r.state)
    setNote(`Closed ${meta.label} · realized ${usd(r.trade.realized ?? 0)}`)
  }

  return (
    <div className="flex h-8 shrink-0 items-center gap-x-3 overflow-x-auto border-b border-border/60 bg-card px-3 font-mono text-[10px]" aria-label="Paper account summary">
      <button
        onClick={goPaper}
        className="inline-flex shrink-0 items-center gap-x-3 whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        title="Open the Paper tab"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wide text-foreground">
          <Wallet size={12} className="text-[#4da3ff]" aria-hidden="true" /> Paper
        </span>
        <span>Cash <span className="font-semibold text-foreground">{usd(acct.cash)}</span></span>
        <span className="hidden sm:inline">Equity <span className="font-semibold text-foreground">{usd(equity)}</span></span>
        <span className={cn(unrealized > 0 && 'text-[#16c784]', unrealized < 0 && 'text-[#ea3943]')}>
          uPnL <span className="font-semibold">{fmtSigned(unrealized, 2)}</span>
        </span>
        <span className="hidden md:inline">{positionCount} position{positionCount === 1 ? '' : 's'}</span>
      </button>

      <span className="hidden h-4 w-px shrink-0 bg-border/60 sm:block" aria-hidden="true" />

      {held ? (
        <span className="inline-flex shrink-0 items-center gap-x-2 whitespace-nowrap text-muted-foreground">
          <span className="hidden lg:inline">{meta.label}</span>
          <span>{fmtQty(held.qty)} @ <span className="text-foreground">{fmtPrice(held.avgEntry, meta.tick)}</span></span>
          <span className="hidden md:inline">now <span className="text-foreground">{live ? fmtPrice(mid, meta.tick) : '—'}</span></span>
          {heldUpl != null && (
            <span className={cn('font-semibold', heldUpl > 0 && 'text-[#16c784]', heldUpl < 0 && 'text-[#ea3943]')}>
              {fmtSigned(heldUpl, 2)}{heldUplPct != null && <span className="hidden sm:inline"> ({fmtPct(heldUplPct)})</span>}
            </span>
          )}
          <button
            onClick={onClose}
            disabled={!live}
            className="inline-flex items-center gap-1 rounded border border-[#ea3943]/50 bg-[#ea3943]/10 px-1.5 py-px font-semibold text-[#ea3943] transition-colors hover:bg-[#ea3943]/20 disabled:cursor-not-allowed disabled:opacity-40"
            title={live ? `Market-sell the whole ${meta.label} paper position` : `Waiting for live ${meta.label} price`}
          >
            <X size={11} aria-hidden="true" /> Close
          </button>
        </span>
      ) : (
        <span className="hidden shrink-0 whitespace-nowrap text-muted-foreground sm:inline">No {meta.label} position</span>
      )}

      {note && <span className="shrink-0 whitespace-nowrap text-[#f0b90b]" role="status">{note}</span>}
    </div>
  )
}
