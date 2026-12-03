import {
  MARKETS,
  type Candle,
  type ConnectionState,
  type Increments,
  type MarketEvent,
  type MarketId,
} from '../feed/events.ts'
import {
  addBackfill,
  addTrade,
  candlesFrom,
  createCandleSeries,
  type CandleSeries,
} from './candle-series.ts'
import { createBook, replaceSide, updateSide, type Book } from './book.ts'
import { createTradeRing, pushTrade, type TradeRing } from './trade-ring.ts'

export type { Candle, ConnectionState, Increments, MarketEvent, MarketId }
export { MARKETS }
export type { Trade } from './trade-ring.ts'
export type { CandleSeries } from './candle-series.ts'
export type { Book, Level } from './book.ts'

const TRADES_KEPT = 4096
const CANDLES_KEPT = 4096

export const INTERVALS = ['1s', '5s', '30s', '1m'] as const
export type Interval = (typeof INTERVALS)[number]
export const INTERVAL_MS: Record<Interval, number> = {
  '1s': 1000,
  '5s': 5000,
  '30s': 30_000,
  '1m': 60_000,
}

export interface MarketData {
  increments: Increments | null
  /** Ticks (ADR 0011); null until the first Trade. */
  lastPrice: number | null
  lastTradeTime: number
  trades: TradeRing
  /** Built from Trades at every Interval at once (ADR 0006); 1m also holds the backfill. */
  candles: Record<Interval, CandleSeries>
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
    candles: {
      '1s': createCandleSeries(INTERVAL_MS['1s'], CANDLES_KEPT),
      '5s': createCandleSeries(INTERVAL_MS['5s'], CANDLES_KEPT),
      '30s': createCandleSeries(INTERVAL_MS['30s'], CANDLES_KEPT),
      '1m': createCandleSeries(INTERVAL_MS['1m'], CANDLES_KEPT),
    },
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
      for (const interval of INTERVALS) addTrade(market.candles[interval], price, size, time)
      if (time >= market.lastTradeTime) {
        market.lastPrice = price
        market.lastTradeTime = time
      }
      break
    }
    case 'backfill':
      addBackfill(state.markets[event.market].candles['1m'], event.candles)
      break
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

/** One Market's Candles at one Interval, oldest first. */
export function candlesOf(state: MarketState, market: MarketId, interval: Interval): Candle[] {
  return candlesFrom(state.markets[market].candles[interval], -Infinity)
}
