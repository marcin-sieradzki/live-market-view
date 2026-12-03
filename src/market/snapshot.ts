import type { BookSide } from './book.ts'
import { copyCandlesBefore, newestCandle, putCandle, type Building } from './candle-series.ts'
import {
  INTERVALS,
  MARKETS,
  type ConnectionState,
  type Interval,
  type MarketId,
  type MarketState,
  type SessionStats,
} from './market-state.ts'

/** Levels a Snapshot keeps per side, nearest the Spread first: far more than the 60 shown (ADR 0005). */
export const SNAPSHOT_LEVELS = 1000

/** One side's nearest Levels, in the Book's own order (worst first, best last). */
interface SideSnapshot {
  /** Ticks fit 32 bits: 2^31 cents is over 21 million dollars (ADR 0011). */
  prices: Int32Array
  sizes: Float64Array
}

interface MarketSnapshot {
  bids: SideSnapshot
  asks: SideSnapshot
  seq: number
  stale: boolean
  lastPrice: number | null
  lastTradeTime: number
  lastTradeId: number
  previousPrice: number | null
  previousDirection: 'up' | 'down'
  stats: SessionStats
  openTime: number
  /** The newest Candle of each Interval as built so far, so the Candle a Snapshot cuts through is whole. */
  newest: Record<Interval, Building | null>
}

/** A saved copy of the Book, and what else market state needs to start from that moment (ADR 0005). */
export interface Snapshot {
  connection: ConnectionState
  gaps: number
  markets: Record<MarketId, MarketSnapshot>
}

function saveSide(side: BookSide, levels: number): SideSnapshot {
  const from = Math.max(0, side.prices.length - levels)
  const prices = Int32Array.from(side.prices.slice(from))
  const sizes = new Float64Array(prices.length)
  for (let i = 0; i < prices.length; i += 1) sizes[i] = side.sizes.get(prices[i]!)!
  return { prices, sizes }
}

function restoreSide(side: BookSide, saved: SideSnapshot): void {
  const sizes = new Map<number, number>()
  for (let i = 0; i < saved.prices.length; i += 1) sizes.set(saved.prices[i]!, saved.sizes[i]!)
  side.prices = Array.from(saved.prices)
  side.sizes = sizes
}

export function takeSnapshot(state: MarketState, levels = SNAPSHOT_LEVELS): Snapshot {
  const markets = {} as Record<MarketId, MarketSnapshot>
  for (const market of MARKETS) {
    const data = state.markets[market]
    const newest = {} as Record<Interval, Building | null>
    for (const interval of INTERVALS) newest[interval] = newestCandle(data.candles[interval])
    markets[market] = {
      bids: saveSide(data.book.bids, levels),
      asks: saveSide(data.book.asks, levels),
      seq: data.book.seq,
      stale: data.book.stale,
      lastPrice: data.lastPrice,
      lastTradeTime: data.lastTradeTime,
      lastTradeId: data.lastTradeId,
      previousPrice: data.previousPrice,
      previousDirection: data.previousDirection,
      stats: { ...data.stats },
      openTime: data.openTime,
      newest,
    }
  }
  return { connection: state.connection, gaps: state.gaps, markets }
}

/**
 * Puts a Snapshot's Books, their Stale flags, the Gaps so far and the Connection state into
 * `state`, so a Gap recorded live shows when Replay seeks past it (ADR 0007).
 */
export function restoreBooks(state: MarketState, snapshot: Snapshot): void {
  state.connection = snapshot.connection
  state.gaps = snapshot.gaps
  for (const market of MARKETS) {
    const { book } = state.markets[market]
    const saved = snapshot.markets[market]
    restoreSide(book.bids, saved.bids)
    restoreSide(book.asks, saved.asks)
    book.seq = saved.seq
    book.stale = saved.stale
  }
}

/**
 * Starts `state`'s Trade-built values at a Snapshot: last price, Session stats, the trade ids
 * taken, and the Candles. The Candles `history` holds before the Snapshot's newest one are copied
 * as they are, then that newest Candle as it stood.
 */
export function seedFromSnapshot(state: MarketState, snapshot: Snapshot, history: MarketState) {
  for (const market of MARKETS) {
    const data = state.markets[market]
    const saved = snapshot.markets[market]
    data.lastPrice = saved.lastPrice
    data.lastTradeTime = saved.lastTradeTime
    data.lastTradeId = saved.lastTradeId
    data.previousPrice = saved.previousPrice
    data.previousDirection = saved.previousDirection
    data.stats = { ...saved.stats }
    data.openTime = saved.openTime
    for (const interval of INTERVALS) {
      const newest = saved.newest[interval]
      const series = data.candles[interval]
      if (!newest) continue
      copyCandlesBefore(history.markets[market].candles[interval], series, newest.start)
      putCandle(series, newest)
    }
  }
}

/** Bytes a Snapshot's typed arrays take. */
export function snapshotBytes(snapshot: Snapshot): number {
  let bytes = 0
  for (const market of MARKETS) {
    for (const side of [snapshot.markets[market].bids, snapshot.markets[market].asks]) {
      bytes += side.prices.byteLength + side.sizes.byteLength
    }
  }
  return bytes
}
