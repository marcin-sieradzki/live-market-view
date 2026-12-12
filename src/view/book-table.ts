import {
  BOOK_ROWS,
  MARKETS,
  type BookChange,
  type Increments,
  type MarketId,
} from '../session/protocol.ts'
import { formatSize, formatUnits } from './format.ts'
import { setText } from './set-text.ts'

/** The rows the worker sent for one Market: flat `[price, size, …]`, row 0 nearest the Spread. */
interface Rows {
  bids: Float64Array
  asks: Float64Array
}

/** One row of the table as created by the React shell, and what was last written into it. */
interface RowCells {
  row: HTMLTableRowElement
  /** The depth bar, whose `--depth` scales it from the right. */
  bar: HTMLElement
  price: HTMLElement
  size: HTMLElement
  total: HTMLElement
  shownPrice: number
  shownSize: number
  shownTotal: number
  shownDepth: string
  /** When the size cell last started to flash, and the `--flash` value last written. */
  flashAt: number
  shownFlash: string
}

/** A size cell flashes when its Level's size changes by more than this share (design D's motion). */
const FLASH_JUMP = 0.5
/** The flash fades out over this long. */
const FLASH_MS = 450
/** A cell starts a flash at most three times a second (WCAG 2.3.1). */
const FLASH_GAP_MS = 1000 / 3

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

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
/** Some size cell is still fading out of a flash, so the loop keeps painting the Book. */
let fading = false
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
      bar: size!.querySelector<HTMLElement>('[data-part="bar"]') ?? row,
      price: price!,
      size: size!.querySelector<HTMLElement>('[data-part="size"]') ?? size!,
      total: total!,
      shownPrice: NaN,
      shownSize: NaN,
      shownTotal: NaN,
      shownDepth: '',
      flashAt: -Infinity,
      shownFlash: '',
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

/**
 * Drops the rows kept at once, for a Frame update that starts a new state (Replay, Back to live),
 * or one Market's, when it joins the state again.
 */
export function clearBookRows(only?: MarketId): void {
  for (const market of only ? [only] : MARKETS) {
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

/** Starts a flash when the Level a row shows changed size by more than half. */
function maybeFlash(c: RowCells, size: number, now: number): void {
  if (!(c.shownSize > 0) || size <= 0) return
  if (Math.abs(size - c.shownSize) <= c.shownSize * FLASH_JUMP) return
  if (now - c.flashAt < FLASH_GAP_MS || reducedMotion.matches) return
  c.flashAt = now
}

/** Writes the size cell's `--flash`, 1 fading to 0; true while it is still fading. */
function paintFlash(c: RowCells, now: number): boolean {
  const left = Math.max(0, 1 - (now - c.flashAt) / FLASH_MS)
  const flash = left.toFixed(2)
  if (flash !== c.shownFlash) {
    c.size.style.setProperty('--flash', flash)
    c.shownFlash = flash
  }
  return left > 0
}

function paintSide(
  side: Float64Array,
  sideCells: RowCells[],
  most: number,
  inc: Increments,
  now: number,
  flash: boolean,
  /** Stress mode's "before": every cell's text and variables are written, changed or not. */
  every: boolean,
) {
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
    const moved = shownPrice !== c.shownPrice
    // Another Level moved into the row: its flash, if any, belonged to the one before.
    if (moved) c.flashAt = -Infinity
    else if (flash && size !== c.shownSize) maybeFlash(c, size, now)
    if (every || moved) {
      setText(c.price, filled ? formatUnits(price, inc.price) : '')
      c.shownPrice = shownPrice
    }
    if (every || size !== c.shownSize) {
      setText(c.size, filled ? formatSize(size, inc.size) : '')
      c.shownSize = size
    }
    if (every || shownTotal !== c.shownTotal) {
      setText(c.total, filled ? formatSize(total, inc.size) : '')
      c.shownTotal = shownTotal
    }
    const depth = filled && most > 0 ? (total / most).toFixed(3) : '0'
    if (every || depth !== c.shownDepth) {
      c.bar.style.setProperty('--depth', depth)
      c.shownDepth = depth
    }
    if (every) c.shownFlash = ''
    if (paintFlash(c, now)) fading = true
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
 * (ADR 0002): text, the `--depth` variable that sizes each row's depth bar, and the `--flash`
 * variable of a size cell whose Level jumped by more than half. Totals and bars are worked out
 * here from the 16 rows a side, which is all the view keeps (ADR 0010). `flash` is false on the
 * first paint after the tab opens, so sizes that changed while it was closed do not all flash.
 */
export function paintBook(
  market: MarketId,
  increments: Increments | null,
  lastPrice: number | null,
  now: number,
  flash: boolean,
  everyCell = false,
): void {
  if (!cells || !increments) return
  const key = `${market} ${increments.price} ${increments.size}`
  if (key !== shownKey) {
    for (const c of [...cells.bids, ...cells.asks]) {
      c.shownPrice = c.shownSize = c.shownTotal = NaN
      c.shownDepth = ''
      c.flashAt = -Infinity
    }
    shownKey = key
  }
  fading = false
  const { bids, asks } = rows[market]
  // Depth bars share one scale: the deeper side's cumulative size over its 16 rows.
  const most = Math.max(sideTotal(bids), sideTotal(asks))
  paintSide(bids, cells.bids, most, increments, now, flash, everyCell)
  paintSide(asks, cells.asks, most, increments, now, flash, everyCell)

  const bestBid = bids[1]! > 0 ? bids[0]! : null
  const bestAsk = asks[1]! > 0 ? asks[0]! : null
  const spread =
    bestBid !== null && bestAsk !== null ? formatUnits(bestAsk - bestBid, increments.price) : '—'
  if (spreadLabel && spread !== shownSpread) {
    setText(spreadLabel, spread)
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
    setText(lastLabel, last)
    lastLabel.dataset.direction = direction[market]
    shownLast = shown
  }
}

/** True while a size cell is still fading out of a flash. */
export function bookFading(): boolean {
  return fading
}

/** The best bid and best ask of one Market's rows, in ticks; null for an empty side. */
export function bestPrices(market: MarketId): { bid: number | null; ask: number | null } {
  const { bids, asks } = rows[market]
  return { bid: bids[1]! > 0 ? bids[0]! : null, ask: asks[1]! > 0 ? asks[0]! : null }
}
