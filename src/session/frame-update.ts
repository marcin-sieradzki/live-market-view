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
import { tradesSince } from '../market/trade-ring.ts'

export interface MarketChange {
  increments?: Increments
  lastPrice?: number
  /** Trades since the last Frame update, oldest first. */
  trades: Trade[]
  /** Per Interval that changed: the Candles appended since the last Frame plus the forming one. */
  candles?: Partial<Record<Interval, Candle[]>>
}

/** What changed since the last Frame update; the worker sends this and nothing else (ADR 0010). */
export interface FrameUpdate {
  connection?: ConnectionState
  markets: Partial<Record<MarketId, MarketChange>>
}

interface Sent {
  increments: Increments | null
  lastPrice: number | null
  tradesSeen: number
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
    sent[market] = { increments: null, lastPrice: null, tradesSeen: 0 }
    candlesSent[market] = {} as Record<Interval, CandlesSent>
    for (const interval of INTERVALS) {
      candlesSent[market][interval] = { revision: 0, edits: 0, newest: -Infinity }
    }
  }

  return {
    /** The change since the previous call, or null when there is none. */
    take(state: MarketState): FrameUpdate | null {
      const update: FrameUpdate = { markets: {} }
      let changed = false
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
        for (const interval of INTERVALS) {
          const candles = candleChange(data.candles[interval], candlesSent[market][interval])
          if (!candles) continue
          change.candles ??= {}
          change.candles[interval] = candles
          marketChanged = true
        }
        if (!marketChanged) continue
        sent[market] = {
          increments: data.increments,
          lastPrice: data.lastPrice,
          tradesSeen: data.trades.total,
        }
        update.markets[market] = change
        changed = true
      }
      return changed ? update : null
    },
  }
}
