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
import { createBook, cumulativeLevels, replaceSide, updateSide, type Book } from './book.ts'
import {
  createTradeRing,
  latestTrades as latestOf,
  pushTrade,
  type Trade,
  type TradeRing,
} from './trade-ring.ts'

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

/** A Market's Trades since the Session began, in ticks and size units (ADR 0011). */
export interface SessionStats {
  /** The earliest Trade's price by exchange time; the change is measured from it. */
  open: number | null
  high: number | null
  low: number | null
  volume: number
}

export interface MarketData {
  increments: Increments | null
  /** Ticks (ADR 0011); null until the first Trade. */
  lastPrice: number | null
  lastTradeTime: number
  trades: TradeRing
  /** The highest trade id taken, so a Trade sent again (after a resubscribe) is taken once. */
  lastTradeId: number
  /** Ticks of the Trade that arrived last, for its successor's direction. */
  previousPrice: number | null
  previousDirection: 'up' | 'down'
  stats: SessionStats
  /** Exchange time of the Trade `stats.open` came from. */
  openTime: number
  /** Built from Trades at every Interval at once (ADR 0006); 1m also holds the backfill. */
  candles: Record<Interval, CandleSeries>
  book: Book
}

export interface MarketState {
  connection: ConnectionState
  /** Gaps in the Feed since the Session began (ADR 0007). */
  gaps: number
  markets: Record<MarketId, MarketData>
}

function createMarket(): MarketData {
  return {
    increments: null,
    lastPrice: null,
    lastTradeTime: -Infinity,
    trades: createTradeRing(TRADES_KEPT),
    lastTradeId: -Infinity,
    previousPrice: null,
    previousDirection: 'up',
    stats: { open: null, high: null, low: null, volume: 0 },
    openTime: Infinity,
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
    gaps: 0,
    markets: { 'BTC-USD': createMarket(), 'ETH-USD': createMarket() },
  }
}

/** Pure: no socket, timer or DOM (ADR 0009), so live and Replay give the same state. */
export function applyEvent(state: MarketState, event: MarketEvent): void {
  switch (event.kind) {
    case 'trade': {
      const market = state.markets[event.market]
      const { price, size, side, time } = event
      const id = Number(event.tradeId)
      if (id <= market.lastTradeId) break
      if (Number.isFinite(id)) market.lastTradeId = id
      const before = market.previousPrice
      const direction =
        before === null || price === before
          ? market.previousDirection
          : price > before
            ? 'up'
            : 'down'
      market.previousPrice = price
      market.previousDirection = direction
      pushTrade(market.trades, { price, size, side, time, direction })
      const { stats } = market
      if (time < market.openTime) {
        stats.open = price
        market.openTime = time
      }
      if (stats.high === null || price > stats.high) stats.high = price
      if (stats.low === null || price < stats.low) stats.low = price
      stats.volume += size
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
      // A snapshot rebuilds the Book; an update never un-Stales it (ADR 0007).
      if (event.snapshot) book.stale = false
      break
    }
    case 'increments':
      state.markets[event.market].increments = event.increments
      break
    case 'connection':
      state.connection = event.state
      break
    case 'stale':
      for (const market of MARKETS) state.markets[market].book.stale = true
      if (event.reason === 'gap') state.gaps += 1
      break
    case 'heartbeat':
      break
  }
}

/** One Market's Candles at one Interval, oldest first. */
export function candlesOf(state: MarketState, market: MarketId, interval: Interval): Candle[] {
  return candlesFrom(state.markets[market].candles[interval], -Infinity)
}

/** One Market's newest `n` Trades, newest first. */
export function latestTrades(state: MarketState, market: MarketId, n: number): Trade[] {
  return latestOf(state.markets[market].trades, n)
}

/** The depth chart's data: each side's nearest `n` Levels with their running totals. */
export interface Depth {
  /** Flat `[price, cumulative size, …]`, nearest the Spread first. */
  bids: number[]
  asks: number[]
}

export function depthOf(state: MarketState, market: MarketId, n: number): Depth {
  const { book } = state.markets[market]
  return { bids: cumulativeLevels(book.bids, n), asks: cumulativeLevels(book.asks, n) }
}
