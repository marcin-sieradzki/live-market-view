export const MARKETS = ['BTC-USD', 'ETH-USD'] as const
export type MarketId = (typeof MARKETS)[number]

export function isMarketId(value: unknown): value is MarketId {
  return MARKETS.includes(value as MarketId)
}

/** Decimal strings, as the exchange states them: one tick of price, one unit of size. */
export interface Increments {
  price: string
  size: string
}

/** `connecting` is the first connect only; see the Feed adapter for when each applies. */
export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'stale' | 'offline'

/**
 * Why every Book went Stale (ADR 0007): a Gap in the sequence numbers, 5 s of silence, the socket
 * closing, or the worker restarting with no Book yet rebuilt.
 */
export type StaleReason = 'gap' | 'silence' | 'closed' | 'restart'

/** Open, high, low and close in ticks, volume in size units (ADR 0011); `start` in exchange ms. */
export interface Candle {
  start: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** `seq` is the Feed's sequence number, carried so a skipped one can be found (ADR 0007). */
export type MarketEvent =
  | {
      kind: 'trade'
      seq: number
      receivedAt: number
      market: MarketId
      /** The exchange's trade id, increasing with exchange time. */
      tradeId: number
      /** Ticks of the Market's price increment (ADR 0011). */
      price: number
      /** Units of the Market's size increment. */
      size: number
      /** The maker's side: Coinbase prints BUY at the bid and SELL at the ask (docs/coinbase-feed.md). */
      side: 'buy' | 'sell'
      /** Exchange time, ms since the epoch (ADR 0013). */
      time: number
    }
  /** 1m Candles from the exchange's REST API, filling the chart before this Session (ADR 0006). */
  | { kind: 'backfill'; receivedAt: number; market: MarketId; candles: Candle[] }
  | {
      /** One Market's part of a `level2` message: a whole new Book, or the Levels that changed. */
      kind: 'book'
      seq: number
      receivedAt: number
      market: MarketId
      /** True for a snapshot, which replaces the Book; false for an update. */
      snapshot: boolean
      /** Flat `[price, size, price, size, …]` in ticks and size units; size 0 removes the Level. */
      bids: number[]
      asks: number[]
    }
  | { kind: 'heartbeat'; seq: number; receivedAt: number; counter: number }
  | { kind: 'increments'; receivedAt: number; market: MarketId; increments: Increments }
  | { kind: 'connection'; receivedAt: number; state: ConnectionState }
  /** Every Book is Stale until its next snapshot; logged so Replay shows Gaps too (ADR 0007). */
  | { kind: 'stale'; receivedAt: number; reason: StaleReason }
