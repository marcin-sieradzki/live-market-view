import {
  MARKETS,
  type ConnectionState,
  type Increments,
  type MarketId,
  type MarketState,
  type Trade,
} from '../market/market-state.ts'
import { topLevels, type BookSide } from '../market/book.ts'
import { tradesSince } from '../market/trade-ring.ts'

/** Levels per side the Book table shows (ADR 0002). */
export const BOOK_ROWS = 16

/** One row of one side of the Book table, 0 nearest the Spread; size 0 means an empty row. */
export interface BookRow {
  row: number
  price: number
  size: number
}

/** The rows of the Book table that changed since the last Frame update. */
export interface BookChange {
  bids: BookRow[]
  asks: BookRow[]
}

export interface MarketChange {
  increments?: Increments
  lastPrice?: number
  book?: BookChange
  /** The Book's Stale flag, when it changed (ADR 0007). */
  stale?: boolean
  /** Trades since the last Frame update, oldest first. */
  trades: Trade[]
}

/** What the worker received since the last Frame update, for the status bar. */
export interface FrameStats {
  /** Feed messages, as they came off the socket or the fixture. */
  messages: number
  /** Market events parsed from them. */
  events: number
}

/** What changed since the last Frame update; the worker sends this and nothing else (ADR 0010). */
export interface FrameUpdate {
  connection?: ConnectionState
  /** Gaps in the Feed since the last Frame update, when there were any. */
  gaps?: number
  markets: Partial<Record<MarketId, MarketChange>>
  /** Absent when nothing was received since the last Frame update. */
  stats?: FrameStats
}

interface Sent {
  increments: Increments | null
  lastPrice: number | null
  stale: boolean
  tradesSeen: number
  /** Flat `[price, size, …]` of the rows last sent, per side. */
  bids: number[]
  asks: number[]
}

function emptyRows(): number[] {
  return new Array<number>(BOOK_ROWS * 2).fill(0)
}

/** The rows of a side that differ from those last sent; updates `shown` to match. */
function changedRows(side: BookSide, shown: number[]): BookRow[] {
  const top = topLevels(side, BOOK_ROWS)
  const out: BookRow[] = []
  for (let row = 0; row < BOOK_ROWS; row += 1) {
    const price = top[row]?.price ?? 0
    const size = top[row]?.size ?? 0
    if (shown[row * 2] === price && shown[row * 2 + 1] === size) continue
    shown[row * 2] = price
    shown[row * 2 + 1] = size
    out.push({ row, price, size })
  }
  return out
}

export function createFrameUpdater() {
  let connection: ConnectionState = 'offline'
  let gaps = 0
  const sent = {} as Record<MarketId, Sent>
  for (const market of MARKETS) {
    sent[market] = {
      increments: null,
      lastPrice: null,
      stale: false,
      tradesSeen: 0,
      bids: emptyRows(),
      asks: emptyRows(),
    }
  }

  return {
    /** The change since the previous call, or null when there is none. */
    take(state: MarketState, received?: FrameStats): FrameUpdate | null {
      const update: FrameUpdate = { markets: {} }
      let changed = false
      if (received && (received.messages > 0 || received.events > 0)) {
        update.stats = { messages: received.messages, events: received.events }
        changed = true
      }
      if (state.connection !== connection) {
        connection = state.connection
        update.connection = connection
        changed = true
      }
      if (state.gaps !== gaps) {
        update.gaps = state.gaps - gaps
        gaps = state.gaps
        changed = true
      }
      for (const market of MARKETS) {
        const data = state.markets[market]
        const last = sent[market]
        const change: MarketChange = { trades: tradesSince(data.trades, last.tradesSeen) }
        let marketChanged = change.trades.length > 0
        if (data.increments !== last.increments && data.increments) {
          change.increments = data.increments
          marketChanged = true
        }
        if (data.lastPrice !== last.lastPrice && data.lastPrice !== null) {
          change.lastPrice = data.lastPrice
          marketChanged = true
        }
        if (data.book.stale !== last.stale) {
          change.stale = data.book.stale
          marketChanged = true
        }
        const bids = changedRows(data.book.bids, last.bids)
        const asks = changedRows(data.book.asks, last.asks)
        if (bids.length > 0 || asks.length > 0) {
          change.book = { bids, asks }
          marketChanged = true
        }
        if (!marketChanged) continue
        last.increments = data.increments
        last.lastPrice = data.lastPrice
        last.stale = data.book.stale
        last.tradesSeen = data.trades.total
        update.markets[market] = change
        changed = true
      }
      return changed ? update : null
    },
  }
}
