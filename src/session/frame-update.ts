import {
  MARKETS,
  type ConnectionState,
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

export function createFrameUpdater() {
  let connection: ConnectionState = 'offline'
  const sent = {} as Record<MarketId, Sent>
  for (const market of MARKETS) {
    sent[market] = { increments: null, lastPrice: null, tradesSeen: 0 }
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
