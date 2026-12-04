import {
  MARKETS,
  TRADE_ROWS,
  type Increments,
  type MarketId,
  type Trade,
} from '../session/protocol.ts'
import { formatSize, formatUnits } from './format.ts'

/**
 * One Market's newest Trades as the worker sent them (ADR 0010): a ring of `TRADE_ROWS`, and the
 * count of all Trades received, which numbers each one so a row knows whether it changed.
 */
interface TradeMirror {
  items: (Trade | undefined)[]
  total: number
}

interface RowCells {
  row: HTMLTableRowElement
  arrow: HTMLElement
  direction: HTMLElement
  price: HTMLElement
  size: HTMLElement
  time: HTMLElement
  /** Number of the Trade the row shows; -1 for an empty row. */
  shown: number
}

const mirrors = {} as Record<MarketId, TradeMirror>
for (const market of MARKETS) {
  mirrors[market] = { items: new Array<Trade | undefined>(TRADE_ROWS), total: 0 }
}

let cells: RowCells[] = []
let shownKey = ''
let changed = true

/** Called by the React shell with the Trades table it created once, `TRADE_ROWS` rows. */
export function attachTradesTable(table: HTMLTableElement | null): void {
  cells = []
  if (table) {
    for (const row of table.querySelectorAll<HTMLTableRowElement>('tr[data-trade]')) {
      const [price, size, time] = row.cells
      cells[Number(row.dataset.trade)] = {
        row,
        arrow: price!.querySelector<HTMLElement>('[data-part="arrow"]')!,
        direction: price!.querySelector<HTMLElement>('[data-part="direction"]')!,
        price: price!.querySelector<HTMLElement>('[data-part="price"]')!,
        size: size!,
        time: time!,
        shown: -2,
      }
    }
  }
  shownKey = ''
  changed = true
}

/** Markets whose Trades a restarted worker sends again from its own start. */
const resetPending = new Set<MarketId>()

/** After a worker restart, the old Trades stay listed until the new worker's first ones arrive. */
export function resetTrades(): void {
  for (const market of MARKETS) resetPending.add(market)
}

/**
 * Drops the Trades listed at once, for a Frame update that starts a new state (Replay, Back to
 * live), or one Market's, when it joins the state again.
 */
export function clearTrades(only?: MarketId): void {
  for (const market of only ? [only] : MARKETS) {
    resetPending.delete(market)
    mirrors[market] = { items: new Array<Trade | undefined>(TRADE_ROWS), total: 0 }
  }
  for (const c of cells) c.shown = -2
}

/** Keeps the Trades a Frame update sent, oldest first. */
export function applyTrades(market: MarketId, trades: readonly Trade[]): void {
  if (trades.length > 0 && resetPending.delete(market)) {
    mirrors[market] = { items: new Array<Trade | undefined>(TRADE_ROWS), total: 0 }
    for (const c of cells) c.shown = -2
  }
  const mirror = mirrors[market]
  for (const trade of trades) {
    mirror.items[mirror.total % TRADE_ROWS] = trade
    mirror.total += 1
  }
  if (trades.length > 0) changed = true
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/** Exchange time (ADR 0013) on the local clock, to a tenth of a second. */
function clock(time: number): string {
  const d = new Date(time)
  const tenths = Math.floor(d.getMilliseconds() / 100)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${tenths}`
}

/**
 * Writes one Market's newest Trades into the fixed rows, newest first, touching only rows whose
 * Trade changed (ADR 0002). Direction is an arrow and a hidden word as well as the row's colour.
 */
export function paintTrades(market: MarketId, increments: Increments | null): void {
  if (cells.length === 0 || !increments) return
  const key = `${market} ${increments.price} ${increments.size}`
  if (key === shownKey && !changed) return
  if (key !== shownKey) {
    for (const c of cells) c.shown = -2
    shownKey = key
  }
  changed = false
  const mirror = mirrors[market]
  for (let row = 0; row < TRADE_ROWS; row += 1) {
    const c = cells[row]
    if (!c) continue
    const number = mirror.total - 1 - row
    const trade =
      number >= 0 && number >= mirror.total - TRADE_ROWS
        ? mirror.items[number % TRADE_ROWS]
        : undefined
    const shown = trade ? number : -1
    if (shown === c.shown) continue
    c.shown = shown
    if (!trade) {
      c.arrow.textContent = c.direction.textContent = c.price.textContent = ''
      c.size.textContent = c.time.textContent = ''
      continue
    }
    const up = trade.direction === 'up'
    c.row.dataset.direction = trade.direction
    c.arrow.textContent = up ? '▲' : '▼'
    c.direction.textContent = up ? 'up ' : 'down '
    c.price.textContent = formatUnits(trade.price, increments.price)
    c.size.textContent = formatSize(trade.size, increments.size)
    c.time.textContent = clock(trade.time)
  }
}
