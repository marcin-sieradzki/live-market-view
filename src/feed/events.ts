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

export type ConnectionState = 'live' | 'reconnecting' | 'stale' | 'offline'

/** `seq` is the Feed's sequence number, carried so a skipped one can be found (ADR 0007). */
export type MarketEvent =
  | {
      kind: 'trade'
      seq: number
      receivedAt: number
      market: MarketId
      tradeId: string
      /** Ticks of the Market's price increment (ADR 0011). */
      price: number
      /** Units of the Market's size increment. */
      size: number
      side: 'buy' | 'sell'
      /** Exchange time, ms since the epoch (ADR 0013). */
      time: number
    }
  | { kind: 'heartbeat'; seq: number; receivedAt: number; counter: number }
  | { kind: 'increments'; receivedAt: number; market: MarketId; increments: Increments }
  | { kind: 'connection'; receivedAt: number; state: ConnectionState }
