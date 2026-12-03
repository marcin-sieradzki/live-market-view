export interface Trade {
  price: number
  size: number
  side: 'buy' | 'sell'
  time: number
  /**
   * The price change from the Trade before, in arrival order; an unchanged price keeps the last
   * direction. Drawn as the arrow, since whether Coinbase's `side` is the taker's is unchecked.
   */
  direction: 'up' | 'down'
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

/** The newest `n` Trades, newest first. */
export function latestTrades(ring: TradeRing, n: number): Trade[] {
  const from = Math.max(0, ring.total - ring.capacity, ring.total - n)
  const out: Trade[] = []
  for (let i = ring.total - 1; i >= from; i -= 1) out.push(ring.items[i % ring.capacity]!)
  return out
}
