import type { BookSide } from './book.ts'
import { copyCandlesBefore, newestCandle, putCandle, type Building } from './candle-series.ts'
import {
  INTERVALS,
  marketOf,
  marketsIn,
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
  /** Ticks (ADR 0011); not 32 bits, since real Books hold asks at 30,000,000.00 USD. */
  prices: Float64Array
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
  stats: SessionStats
  openTime: number
  /** The newest Candle of each Interval as built so far, so the Candle a Snapshot cuts through is whole. */
  newest: Record<Interval, Building | null>
}

/** A saved copy of the Book, and what else market state needs to start from that moment (ADR 0005). */
export interface Snapshot {
  connection: ConnectionState
  gaps: number
  /** The Markets market state held at that moment, and only those. */
  markets: Partial<Record<MarketId, MarketSnapshot>>
  /** The Markets streaming at that moment (ADR 0018); absent from a version 1 Recording file. */
  streamed?: MarketId[]
}

function saveSide(side: BookSide, levels: number): SideSnapshot {
  const from = Math.max(0, side.prices.length - levels)
  const prices = Float64Array.from(side.prices.slice(from))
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
  const markets: Snapshot['markets'] = {}
  for (const market of marketsIn(state)) {
    const data = state.markets[market]!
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
      stats: { ...data.stats },
      openTime: data.openTime,
      newest,
    }
  }
  return { connection: state.connection, gaps: state.gaps, markets, streamed: [...state.streamed] }
}

/** The Markets a Snapshot holds. */
const savedIn = (snapshot: Snapshot) =>
  Object.entries(snapshot.markets) as [MarketId, MarketSnapshot][]

/**
 * Puts a Snapshot's Books, their Stale flags, the Gaps so far and the Connection state into
 * `state`, so a Gap recorded live shows when Replay seeks past it (ADR 0007).
 */
export function restoreBooks(state: MarketState, snapshot: Snapshot): void {
  state.connection = snapshot.connection
  state.gaps = snapshot.gaps
  state.streamed = [...(snapshot.streamed ?? [])]
  for (const [market, saved] of savedIn(snapshot)) {
    const { book } = marketOf(state, market)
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
  for (const [market, saved] of savedIn(snapshot)) {
    const data = marketOf(state, market)
    const before = history.markets[market]
    data.lastPrice = saved.lastPrice
    data.lastTradeTime = saved.lastTradeTime
    data.lastTradeId = saved.lastTradeId
    data.stats = { ...saved.stats }
    data.openTime = saved.openTime
    for (const interval of INTERVALS) {
      const newest = saved.newest[interval]
      const series = data.candles[interval]
      if (!newest) continue
      if (before) copyCandlesBefore(before.candles[interval], series, newest.start)
      putCandle(series, newest)
    }
  }
}

/** Bytes a Snapshot's typed arrays take. */
export function snapshotBytes(snapshot: Snapshot): number {
  let bytes = 0
  for (const [, saved] of savedIn(snapshot)) {
    for (const side of [saved.bids, saved.asks]) {
      bytes += side.prices.byteLength + side.sizes.byteLength
    }
  }
  return bytes
}
