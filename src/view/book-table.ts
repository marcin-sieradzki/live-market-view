import {
  BOOK_ROWS,
  MARKETS,
  type BookChange,
  type Increments,
  type MarketId,
} from '../session/protocol.ts'
import { formatSize, formatUnits } from './format.ts'

/** The rows the worker sent for one Market: flat `[price, size, …]`, row 0 nearest the Spread. */
interface Rows {
  bids: Float64Array
  asks: Float64Array
}

/** One row of the table as created by the React shell, and what was last written into it. */
interface RowCells {
  row: HTMLTableRowElement
  price: HTMLElement
  size: HTMLElement
  total: HTMLElement
  shownPrice: number
  shownSize: number
  shownTotal: number
  shownDepth: string
}

const rows = {} as Record<MarketId, Rows>
for (const market of MARKETS) {
  rows[market] = {
    bids: new Float64Array(BOOK_ROWS * 2),
    asks: new Float64Array(BOOK_ROWS * 2),
  }
}

let cells: { bids: RowCells[]; asks: RowCells[] } | null = null
/** The Book panel, whose `data-stale` greys the table and shows the Stale badge (ADR 0007). */
let panel: HTMLElement | null = null
let shownStale: boolean | null = null
/** Markets whose rows a restarted worker will send again from empty. */
const resetPending = new Set<MarketId>()
let lastLabel: HTMLElement | null = null
let spreadLabel: HTMLElement | null = null
/** Which Market and increments the table shows; a change rewrites every cell. */
let shownKey = ''
let shownLast = ''
let shownSpread = ''
const previousLast = {} as Record<MarketId, number | null>
const direction = {} as Record<MarketId, 'up' | 'down'>
for (const market of MARKETS) {
  previousLast[market] = null
  direction[market] = 'up'
}

function collect(table: HTMLTableElement, side: 'bids' | 'asks'): RowCells[] {
  const out: RowCells[] = []
  for (const row of table.querySelectorAll<HTMLTableRowElement>(`tr[data-side="${side}"]`)) {
    const [price, size, total] = row.cells
    out[Number(row.dataset.row)] = {
      row,
      price: price!,
      size: size!,
      total: total!,
      shownPrice: NaN,
      shownSize: NaN,
      shownTotal: NaN,
      shownDepth: '',
    }
  }
  return out
}

/** Called by the React shell with the Book table it created once (ADR 0002). */
export function attachBookTable(table: HTMLTableElement | null): void {
  cells = table ? { bids: collect(table, 'bids'), asks: collect(table, 'asks') } : null
  lastLabel = table?.querySelector<HTMLElement>('[data-book="last"]') ?? null
  spreadLabel = table?.querySelector<HTMLElement>('[data-book="spread"]') ?? null
  panel = table?.closest<HTMLElement>('[data-book-panel]') ?? null
  shownStale = null
  shownKey = ''
  shownLast = ''
  shownSpread = ''
}

/** Drops the rows kept at once, for a Frame update that starts a new state (Replay, Back to live). */
export function clearBookRows(): void {
  for (const market of MARKETS) {
    rows[market].bids.fill(0)
    rows[market].asks.fill(0)
    previousLast[market] = null
  }
}

/** Keeps the rows a Frame update sent; painting happens in `paintBook`. */
export function applyBookChange(market: MarketId, change: BookChange): void {
  const { bids, asks } = rows[market]
  if (resetPending.delete(market)) {
    bids.fill(0)
    asks.fill(0)
  }
  for (const r of change.bids) {
    bids[r.row * 2] = r.price
    bids[r.row * 2 + 1] = r.size
  }
  for (const r of change.asks) {
    asks[r.row * 2] = r.price
    asks[r.row * 2 + 1] = r.size
  }
}

function sideTotal(side: Float64Array): number {
  let total = 0
  for (let row = 0; row < BOOK_ROWS; row += 1) total += side[row * 2 + 1]!
  return total
}

function paintSide(side: Float64Array, sideCells: RowCells[], most: number, inc: Increments) {
  let total = 0
  for (let row = 0; row < BOOK_ROWS; row += 1) {
    const c = sideCells[row]
    if (!c) continue
    const price = side[row * 2]!
    const size = side[row * 2 + 1]!
    total += size
    const filled = size > 0
    // An empty row (size 0) is keyed -1 so its price cell is cleared once.
    const shownPrice = filled ? price : -1
    const shownTotal = filled ? total : 0
    if (shownPrice !== c.shownPrice) {
      c.price.textContent = filled ? formatUnits(price, inc.price) : ''
      c.shownPrice = shownPrice
    }
    if (size !== c.shownSize) {
      c.size.textContent = filled ? formatSize(size, inc.size) : ''
      c.shownSize = size
    }
    if (shownTotal !== c.shownTotal) {
      c.total.textContent = filled ? formatSize(total, inc.size) : ''
      c.shownTotal = shownTotal
    }
    const depth = filled && most > 0 ? (total / most).toFixed(3) : '0'
    if (depth !== c.shownDepth) {
      c.row.style.setProperty('--depth', depth)
      c.shownDepth = depth
    }
  }
}

/**
 * A restarted worker sends each Book's rows as if the table were empty. The old rows stay on
 * screen, Stale, until the new worker's first rows for that Market replace them all.
 */
export function resetBookRows(): void {
  for (const market of MARKETS) resetPending.add(market)
}

/** Greys the Book and shows its Stale badge, whichever tab is open (ADR 0007). */
export function paintBookStale(stale: boolean): void {
  if (panel && stale !== shownStale) {
    panel.dataset.stale = String(stale)
    shownStale = stale
  }
}

/**
 * Writes one Market's Book into the table, touching only the cells whose value changed
 * (ADR 0002): text, and the `--depth` variable that sizes each row's depth bar. Totals and bars
 * are worked out here from the 16 rows a side, which is all the view keeps (ADR 0010).
 */
export function paintBook(
  market: MarketId,
  increments: Increments | null,
  lastPrice: number | null,
): void {
  if (!cells || !increments) return
  const key = `${market} ${increments.price} ${increments.size}`
  if (key !== shownKey) {
    for (const c of [...cells.bids, ...cells.asks]) {
      c.shownPrice = c.shownSize = c.shownTotal = NaN
      c.shownDepth = ''
    }
    shownKey = key
  }
  const { bids, asks } = rows[market]
  // Depth bars share one scale: the deeper side's cumulative size over its 16 rows.
  const most = Math.max(sideTotal(bids), sideTotal(asks))
  paintSide(bids, cells.bids, most, increments)
  paintSide(asks, cells.asks, most, increments)

  const bestBid = bids[1]! > 0 ? bids[0]! : null
  const bestAsk = asks[1]! > 0 ? asks[0]! : null
  const spread =
    bestBid !== null && bestAsk !== null ? formatUnits(bestAsk - bestBid, increments.price) : '—'
  if (spreadLabel && spread !== shownSpread) {
    spreadLabel.textContent = spread
    shownSpread = spread
  }
  if (lastPrice !== null && lastPrice !== previousLast[market]) {
    const before = previousLast[market]
    if (before !== null) direction[market] = lastPrice >= before ? 'up' : 'down'
    previousLast[market] = lastPrice
  }
  const last = lastPrice === null ? '—' : formatUnits(lastPrice, increments.price)
  const shown = `${last} ${direction[market]}`
  if (lastLabel && shown !== shownLast) {
    lastLabel.textContent = last
    lastLabel.dataset.direction = direction[market]
    shownLast = shown
  }
}

/** The best bid and best ask of one Market's rows, in ticks; null for an empty side. */
export function bestPrices(market: MarketId): { bid: number | null; ask: number | null } {
  const { bids, asks } = rows[market]
  return { bid: bids[1]! > 0 ? bids[0]! : null, ask: asks[1]! > 0 ? asks[0]! : null }
}
