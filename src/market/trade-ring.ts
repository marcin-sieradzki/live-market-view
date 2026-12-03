export interface Trade {
  price: number
  size: number
  side: 'buy' | 'sell'
  time: number
}

/** The most recent Trades in a fixed-size buffer, so memory stays flat (ADR 0009). */
export interface TradeRing {
  readonly capacity: number
  /** Every Trade ever pushed; the ring holds the last `capacity` of them. */
  total: number
  items: (Trade | undefined)[]
}

export function createTradeRing(capacity: number): TradeRing {
  return { capacity, total: 0, items: new Array<Trade | undefined>(capacity) }
}

export function pushTrade(ring: TradeRing, trade: Trade): void {
  ring.items[ring.total % ring.capacity] = trade
  ring.total += 1
}

/** The Trades pushed after the first `seen`, oldest first, as far back as the ring still holds. */
export function tradesSince(ring: TradeRing, seen: number): Trade[] {
  const from = Math.max(seen, ring.total - ring.capacity)
  const out: Trade[] = []
  for (let i = from; i < ring.total; i += 1) out.push(ring.items[i % ring.capacity]!)
  return out
}
