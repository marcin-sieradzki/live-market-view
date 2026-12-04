/**
 * The ten Markets on offer: Coinbase's USD Markets with the most 24h volume, stablecoins left out,
 * as checked on 2026-12-04 (ADR 0018, docs/coinbase-feed.md). Fixed here and revisited by hand.
 */
export const MARKETS = [
  'BTC-USD',
  'ETH-USD',
  'ZEC-USD',
  'SOL-USD',
  'XRP-USD',
  'HYPE-USD',
  'NEAR-USD',
  'SUI-USD',
  'LINK-USD',
  'ADA-USD',
] as const
export type MarketId = (typeof MARKETS)[number]

/** Each Market's name, which the Market picker shows and searches. */
export const MARKET_NAMES: Record<MarketId, string> = {
  'BTC-USD': 'Bitcoin',
  'ETH-USD': 'Ether',
  'ZEC-USD': 'Zcash',
  'SOL-USD': 'Solana',
  'XRP-USD': 'XRP',
  'HYPE-USD': 'Hyperliquid',
  'NEAR-USD': 'Near Protocol',
  'SUI-USD': 'Sui',
  'LINK-USD': 'Chainlink',
  'ADA-USD': 'Cardano',
}

/** A Market's base asset, as sizes are shown: BTC for BTC-USD. */
export const baseOf = (market: MarketId) => market.slice(0, -4)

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
 * closing, or the worker restarting with no Book yet rebuilt; or why some did: they `joined` the
 * streamed Markets and wait for their snapshot, or `left` them and are no longer updated (ADR 0018).
 */
export type StaleReason = 'gap' | 'silence' | 'closed' | 'restart' | 'joined' | 'left'

/** Open, high, low and close in ticks, volume in size units (ADR 0011); `start` in exchange ms. */
export interface Candle {
  start: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** What the `ticker` channel says of a Market: prices in ticks, volume in size units (ADR 0011). */
export interface Ticker {
  price: number
  /** The change over 24 hours, in hundredths of a percent. */
  change: number
  /** Traded over 24 hours, in size units. */
  volume: number
  bid: number
  ask: number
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
  /** One Market's `ticker` figures, which every one of the ten gets (ADR 0018). */
  | ({ kind: 'ticker'; seq: number; receivedAt: number; market: MarketId } & Ticker)
  | { kind: 'increments'; receivedAt: number; market: MarketId; increments: Increments }
  | { kind: 'connection'; receivedAt: number; state: ConnectionState }
  /** The Markets whose Book and Trades stream from now on (ADR 0018). */
  | { kind: 'streams'; receivedAt: number; markets: MarketId[] }
  /**
   * Every Book, or only those of `markets`, is Stale until its next snapshot; logged so Replay
   * shows Gaps too (ADR 0007).
   */
  | { kind: 'stale'; receivedAt: number; reason: StaleReason; markets?: MarketId[] }
