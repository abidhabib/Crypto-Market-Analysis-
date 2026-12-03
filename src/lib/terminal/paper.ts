/**
 * paper — virtual spot-trading account for learning.
 *
 * Pure model + localStorage persistence. One account per browser, no
 * backend, no accounts. Rules are deliberately exchange-like:
 *  - starts at $10,000 cash
 *  - market buys/sells execute at the live stream mid price
 *  - spot only: a buy opens/adds to a long (volume-weighted average
 *    entry); a sell can never exceed the held quantity (no shorting)
 *  - 0.1% fee on every execution, charged in cash on top of a buy and
 *    deducted from the proceeds of a sell
 *  - realized PnL is booked on sells: (exit − avg entry) × qty − fee
 */

export const PAPER_STORAGE_KEY = 'fl-paper-v1'
export const PAPER_START_CASH = 10_000
export const PAPER_FEE_RATE = 0.001 // 0.1%
const MAX_TRADES_KEPT = 500

export interface PaperPosition {
  symbol: string
  qty: number
  avgEntry: number
}

export interface PaperTrade {
  id: number
  t: number
  side: 'buy' | 'sell'
  symbol: string
  qty: number
  price: number
  fee: number
  /** Realized PnL booked by this trade; sells only, null on buys. */
  realized: number | null
}

export interface PaperState {
  cash: number
  positions: Record<string, PaperPosition>
  trades: PaperTrade[]
  realizedPnl: number
  totalFees: number
  nextId: number
}

export function freshPaperState(): PaperState {
  return { cash: PAPER_START_CASH, positions: {}, trades: [], realizedPnl: 0, totalFees: 0, nextId: 1 }
}

const round2 = (v: number) => Math.round(v * 100) / 100
const roundQty = (v: number) => Math.round(v * 1e8) / 1e8

function isValidState(x: unknown): x is PaperState {
  if (!x || typeof x !== 'object') return false
  const s = x as PaperState
  return isFinite(s.cash) && s.cash >= 0
    && !!s.positions && typeof s.positions === 'object'
    && Array.isArray(s.trades)
    && isFinite(s.realizedPnl) && isFinite(s.totalFees) && isFinite(s.nextId)
    && Object.values(s.positions).every((p) => p && isFinite(p.qty) && p.qty > 0 && isFinite(p.avgEntry) && p.avgEntry > 0)
}

export function loadPaperState(): PaperState {
  try {
    const raw = localStorage.getItem(PAPER_STORAGE_KEY)
    if (!raw) return freshPaperState()
    const parsed: unknown = JSON.parse(raw)
    return isValidState(parsed) ? parsed : freshPaperState()
  } catch {
    return freshPaperState()
  }
}

/** Dispatched on `window` after every save, so every component showing
 * the account (Paper panel, persistent strip) re-reads and stays in
 * sync within this tab; the native `storage` event covers other tabs. */
export const PAPER_CHANGE_EVENT = 'fl-paper-changed'

export function savePaperState(state: PaperState) {
  try { localStorage.setItem(PAPER_STORAGE_KEY, JSON.stringify(state)) } catch { /* storage unavailable */ }
  try { window.dispatchEvent(new CustomEvent(PAPER_CHANGE_EVENT)) } catch { /* not running in a browser */ }
}

/** Subscribe to paper-account changes from any component or browser
 * tab. Returns an unsubscribe function. */
export function subscribePaperChanges(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === PAPER_STORAGE_KEY) onChange() }
  window.addEventListener(PAPER_CHANGE_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(PAPER_CHANGE_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

/** True once any trade has executed — separates a traded account from
 * the untouched $10,000 starter state. */
export function paperHasTraded(state: PaperState): boolean {
  return state.trades.length > 0
}

export type PaperResult = { ok: true; state: PaperState; trade: PaperTrade } | { ok: false; error: string }

/** Market buy: spend `usd` of asset at `price`; the fee is charged on top. */
export function paperBuy(state: PaperState, symbol: string, usd: number, price: number): PaperResult {
  if (!isFinite(usd) || usd <= 0) return { ok: false, error: 'Enter an amount above $0.' }
  if (!isFinite(price) || price <= 0) return { ok: false, error: 'No live price yet — trading unlocks when the stream is live.' }
  const fee = round2(usd * PAPER_FEE_RATE)
  const total = round2(usd + fee)
  if (total > state.cash) {
    return { ok: false, error: `Not enough cash: $${usd.toFixed(2)} + $${fee.toFixed(2)} fee exceeds your $${state.cash.toFixed(2)} balance.` }
  }
  const qty = roundQty(usd / price)
  if (qty <= 0) return { ok: false, error: 'Amount is too small to buy any quantity at this price.' }
  const prev = state.positions[symbol]
  const newQty = roundQty((prev?.qty ?? 0) + qty)
  const avgEntry = prev ? (prev.qty * prev.avgEntry + qty * price) / newQty : price
  const trade: PaperTrade = { id: state.nextId, t: Date.now(), side: 'buy', symbol, qty, price, fee, realized: null }
  return {
    ok: true,
    trade,
    state: {
      ...state,
      cash: round2(state.cash - total),
      positions: { ...state.positions, [symbol]: { symbol, qty: newQty, avgEntry } },
      trades: [...state.trades, trade].slice(-MAX_TRADES_KEPT),
      totalFees: round2(state.totalFees + fee),
      nextId: state.nextId + 1,
    },
  }
}

/** Market sell of an exact quantity at `price`; proceeds land net of fee. */
export function paperSellQty(state: PaperState, symbol: string, qtyIn: number, price: number): PaperResult {
  if (!isFinite(price) || price <= 0) return { ok: false, error: 'No live price yet — trading unlocks when the stream is live.' }
  const pos = state.positions[symbol]
  if (!pos) return { ok: false, error: `No ${symbol} position to sell.` }
  const qty = roundQty(qtyIn)
  if (!isFinite(qty) || qty <= 0) return { ok: false, error: 'Enter an amount above $0.' }
  if (qty > pos.qty) {
    return { ok: false, error: `You hold ${pos.qty} ${symbol.replace('USDT', '')} — a sell cannot exceed the held quantity (no shorting).` }
  }
  const gross = qty * price
  const fee = round2(gross * PAPER_FEE_RATE)
  const realized = round2((price - pos.avgEntry) * qty - fee)
  const remaining = roundQty(pos.qty - qty)
  const positions = { ...state.positions }
  if (remaining <= 0) delete positions[symbol]
  else positions[symbol] = { ...pos, qty: remaining }
  const trade: PaperTrade = { id: state.nextId, t: Date.now(), side: 'sell', symbol, qty, price, fee, realized }
  return {
    ok: true,
    trade,
    state: {
      ...state,
      cash: round2(state.cash + gross - fee),
      positions,
      trades: [...state.trades, trade].slice(-MAX_TRADES_KEPT),
      realizedPnl: round2(state.realizedPnl + realized),
      totalFees: round2(state.totalFees + fee),
      nextId: state.nextId + 1,
    },
  }
}

/** Market sell sized in USD: converts to a quantity at `price` first. */
export function paperSellUsd(state: PaperState, symbol: string, usd: number, price: number): PaperResult {
  if (!isFinite(usd) || usd <= 0) return { ok: false, error: 'Enter an amount above $0.' }
  if (!isFinite(price) || price <= 0) return { ok: false, error: 'No live price yet — trading unlocks when the stream is live.' }
  return paperSellQty(state, symbol, usd / price, price)
}
