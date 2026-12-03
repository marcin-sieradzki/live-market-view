import {
  MARKETS,
  type ConnectionState,
  type Increments,
  type MarketEvent,
  type MarketId,
} from '../feed/events.ts'
import { createBook, replaceSide, updateSide, type Book } from './book.ts'
import { createTradeRing, pushTrade, type TradeRing } from './trade-ring.ts'

export type { ConnectionState, Increments, MarketEvent, MarketId }
export { MARKETS }
export type { Trade } from './trade-ring.ts'
export type { Book, Level } from './book.ts'

const TRADES_KEPT = 4096

export interface MarketData {
  increments: Increments | null
  /** Ticks (ADR 0011); null until the first Trade. */
  lastPrice: number | null
  lastTradeTime: number
  trades: TradeRing
  book: Book
}

export interface MarketState {
  connection: ConnectionState
  markets: Record<MarketId, MarketData>
}

function createMarket(): MarketData {
  return {
    increments: null,
    lastPrice: null,
    lastTradeTime: -Infinity,
    trades: createTradeRing(TRADES_KEPT),
    book: createBook(),
  }
}

export function createMarketState(): MarketState {
  return {
    connection: 'offline',
    markets: { 'BTC-USD': createMarket(), 'ETH-USD': createMarket() },
  }
}

/** Pure: no socket, timer or DOM (ADR 0009), so live and Replay give the same state. */
export function applyEvent(state: MarketState, event: MarketEvent): void {
  switch (event.kind) {
    case 'trade': {
      const market = state.markets[event.market]
      const { price, size, side, time } = event
      pushTrade(market.trades, { price, size, side, time })
      if (time >= market.lastTradeTime) {
        market.lastPrice = price
        market.lastTradeTime = time
      }
      break
    }
    case 'book': {
      const { book } = state.markets[event.market]
      const apply = event.snapshot ? replaceSide : updateSide
      apply(book.bids, event.bids)
      apply(book.asks, event.asks)
      book.seq = event.seq
      break
    }
    case 'increments':
      state.markets[event.market].increments = event.increments
      break
    case 'connection':
      state.connection = event.state
      break
    case 'heartbeat':
      break
  }
}
