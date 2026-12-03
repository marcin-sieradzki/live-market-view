import {
  earliestEditSince,
  candlesFrom,
  newestStart,
  type CandleSeries,
} from '../market/candle-series.ts'
import {
  INTERVALS,
  MARKETS,
  type Candle,
  type ConnectionState,
  type Interval,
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
  /** Trades since the last Frame update, oldest first. */
  trades: Trade[]
  /** Per Interval that changed: the Candles appended since the last Frame plus the forming one. */
  candles?: Partial<Record<Interval, Candle[]>>
}

/** What the worker received since the last Frame update, for the status bar. */
export interface FrameStats {
  /** Feed messages, as they came off the socket or the fixture. */
  messages: number
  /** Market events parsed from them. */
  events: number
}

/** Which market state the view is shown, and where the Recording and the Playhead are (ADR 0013). */
export interface SessionClock {
  source: 'live' | 'replay'
  /** False only while Replay is paused. */
  playing: boolean
  /** Replay's speed: 1, 5 or 20. */
  speed: number
  /** Receive times the Recording covers, ms since the epoch; at most 5 minutes apart (ADR 0005). */
  start: number
  end: number
  /** The moment shown: `end` while live. */
  playhead: number
}

/** What changed since the last Frame update; the worker sends this and nothing else (ADR 0010). */
export interface FrameUpdate {
  connection?: ConnectionState
  markets: Partial<Record<MarketId, MarketChange>>
  /** Absent when nothing was received since the last Frame update. */
  stats?: FrameStats
  /** Present when it changed since the last Frame update. */
  clock?: SessionClock
  /**
   * The view must drop all it kept (Candles, Book rows, last price) before applying this update:
   * the source changed or Replay seeked, and this update starts the new state from scratch.
   */
  reset?: true
}

interface Sent {
  increments: Increments | null
  lastPrice: number | null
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

/** How far one Candle series has been sent: never resent whole (ADR 0010). */
interface CandlesSent {
  revision: number
  edits: number
  /** Start of the newest Candle sent; it may have been forming, so it is sent again. */
  newest: number
}

function candleChange(series: CandleSeries, sent: CandlesSent): Candle[] | null {
  if (series.revision === sent.revision) return null
  const from = Math.min(sent.newest, earliestEditSince(series, sent.edits))
  sent.revision = series.revision
  sent.edits = series.edits
  sent.newest = newestStart(series)
  return candlesFrom(series, from)
}

export function createFrameUpdater() {
  let connection: ConnectionState = 'offline'
  const sent = {} as Record<MarketId, Sent>
  const candlesSent = {} as Record<MarketId, Record<Interval, CandlesSent>>
  for (const market of MARKETS) {
    sent[market] = {
      increments: null,
      lastPrice: null,
      tradesSeen: 0,
      bids: emptyRows(),
      asks: emptyRows(),
    }
    candlesSent[market] = {} as Record<Interval, CandlesSent>
    for (const interval of INTERVALS) {
      candlesSent[market][interval] = { revision: 0, edits: 0, newest: -Infinity }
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
        const bids = changedRows(data.book.bids, last.bids)
        const asks = changedRows(data.book.asks, last.asks)
        if (bids.length > 0 || asks.length > 0) {
          change.book = { bids, asks }
          marketChanged = true
        }
        for (const interval of INTERVALS) {
          const candles = candleChange(data.candles[interval], candlesSent[market][interval])
          if (!candles) continue
          change.candles ??= {}
          change.candles[interval] = candles
          marketChanged = true
        }
        if (!marketChanged) continue
        last.increments = data.increments
        last.lastPrice = data.lastPrice
        last.tradesSeen = data.trades.total
        update.markets[market] = change
        changed = true
      }
      return changed ? update : null
    },
  }
}
