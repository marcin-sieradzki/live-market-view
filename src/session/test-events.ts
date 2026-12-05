import { topLevels } from '../market/book.ts'
import {
  applyEvent,
  candlesOf,
  createMarketState,
  INTERVALS,
  marketsIn,
  type MarketEvent,
  type MarketId,
  type MarketState,
} from '../market/market-state.ts'
import { tradesSince } from '../market/trade-ring.ts'
import { createRecording, record, type Recording } from './recording.ts'

/** Saved events for the Session's tests (seam 3): no test reaches Coinbase (ADR 0008). */

/** The two Markets the saved events stream, as before there were more on offer. */
export const TWO = ['BTC-USD', 'ETH-USD'] as const satisfies readonly MarketId[]

// 2026-12-03 06:48:00 UTC.
export const T0 = 1_796_280_480_000

/** A deterministic stand-in for the Feed: a Book snapshot per Market, then updates and Trades. */
export function* events(seconds: number, perSecond = 20, start = T0): Generator<MarketEvent> {
  let seq = 0
  let r = 7
  const rand = () => {
    r = (r * 1_103_515_245 + 12_345) % 2_147_483_648
    return r / 2_147_483_648
  }
  const mid: Record<(typeof TWO)[number], number> = { 'BTC-USD': 5_696_243, 'ETH-USD': 159_672 }
  yield { kind: 'connection', receivedAt: start, state: 'live' }
  for (const market of TWO) {
    const bids: number[] = []
    const asks: number[] = []
    for (let i = 1; i <= 200; i += 1) {
      bids.push(mid[market] - i, 1000 + i)
      asks.push(mid[market] + i, 2000 + i)
    }
    seq += 1
    yield { kind: 'book', seq, receivedAt: start, market, snapshot: true, bids, asks }
  }
  for (let k = 0; k < seconds * perSecond; k += 1) {
    const at = start + Math.round(((k + 1) * 1000) / perSecond)
    const market = TWO[k % 2]!
    mid[market] += Math.round((rand() - 0.5) * 6)
    seq += 1
    if (k % 3 === 0) {
      yield {
        kind: 'trade',
        seq,
        receivedAt: at,
        market,
        tradeId: seq,
        price: mid[market],
        size: 1 + Math.floor(rand() * 5_000_000),
        side: rand() < 0.5 ? 'buy' : 'sell',
        // Exchange time a little before the receive time, sometimes out of order.
        time: at - 40 - Math.floor(rand() * 60),
      }
    } else {
      const side = rand() < 0.5 ? 'bids' : 'asks'
      const price = mid[market] + (side === 'bids' ? -1 : 1) * (1 + Math.floor(rand() * 40))
      const size = rand() < 0.3 ? 0 : Math.floor(rand() * 9_000_000)
      yield {
        kind: 'book',
        seq,
        receivedAt: at,
        market,
        snapshot: false,
        bids: side === 'bids' ? [price, size] : [],
        asks: side === 'asks' ? [price, size] : [],
      }
    }
  }
}

export function recordLive(source: Iterable<MarketEvent>): {
  live: MarketState
  recording: Recording
} {
  const live = createMarketState()
  const recording = createRecording()
  for (const event of source) {
    record(recording, event, live)
    applyEvent(live, event)
  }
  return { live, recording }
}

/** What a person can see of a state: Book, Candles, Trades, last price and Connection state. */
export function seen(state: MarketState, levels = 1000) {
  return {
    connection: state.connection,
    gaps: state.gaps,
    markets: marketsIn(state)
      .sort()
      .map((market) => {
        const data = state.markets[market]!
        return {
          market,
          bids: topLevels(data.book.bids, levels),
          asks: topLevels(data.book.asks, levels),
          stale: data.book.stale,
          lastPrice: data.lastPrice,
          stats: data.stats,
          trades: tradesSince(data.trades, 0),
          candles: INTERVALS.map((interval) => candlesOf(state, market, interval)),
        }
      }),
  }
}

/** BTC-USD at about 56,150.00 in 0.01 ticks, a 36,000-Level snapshot, sizes up to 50 BTC. */
export function* realShaped(seconds: number): Generator<MarketEvent> {
  let r = 11
  const rand = () => {
    r = (r * 1_103_515_245 + 12_345) % 2_147_483_648
    return r / 2_147_483_648
  }
  // Sizes in 1e-8 units: some past 2^31 and 2^32 (21.4 and 42.9 BTC).
  const size = () =>
    rand() < 0.1 ? 2_000_000_000 + Math.floor(rand() * 3_000_000_000) : Math.floor(rand() * 9e7)
  const mid = 5_615_000
  const bids: number[] = []
  const asks: number[] = []
  for (let i = 1; i <= 18_000; i += 1) {
    bids.push(mid - i, 1 + size())
    asks.push(mid + i, 1 + size())
  }
  // Real Books hold outliers far from the Spread: asks at 30,000,000.00 and 37,917,019.58.
  asks.push(3_000_000_000, 100, 3_791_701_958, 5_000)
  let seq = 0
  yield { kind: 'connection', receivedAt: T0, state: 'live' }
  yield {
    kind: 'book',
    seq: ++seq,
    receivedAt: T0,
    market: 'BTC-USD',
    snapshot: true,
    bids,
    asks,
  }
  // The exchange's 1m Candles before the Session, volume in size units (ADR 0006).
  const minute = Math.floor(T0 / 60_000) * 60_000
  const candles = Array.from({ length: 30 }, (_, i) => ({
    start: minute - (30 - i) * 60_000,
    open: mid,
    high: mid + 50,
    low: mid - 50,
    close: mid + 5,
    volume: 1_500_000_000 + i * 10_000_000,
  }))
  yield { kind: 'backfill', receivedAt: T0 + 300, market: 'BTC-USD', candles }
  for (let k = 0; k < seconds * 40; k += 1) {
    const at = T0 + 1 + k * 25
    const pairsOf = () => {
      const out: number[] = []
      for (let l = 0; l < 25; l += 1) {
        // Near the Spread, a third of them removals (new_quantity "0").
        out.push(mid + 1 + Math.floor(rand() * 60), rand() < 0.33 ? 0 : size())
      }
      return out
    }
    yield {
      kind: 'book',
      seq: ++seq,
      receivedAt: at,
      market: 'BTC-USD',
      snapshot: false,
      bids: pairsOf().map((v, i) => (i % 2 === 0 ? v - 62 : v)),
      asks: pairsOf(),
    }
    if (k % 4 === 0) {
      yield {
        kind: 'trade',
        seq: ++seq,
        receivedAt: at,
        market: 'BTC-USD',
        tradeId: 1_155_430_937 + k,
        price: mid + Math.floor(rand() * 20) - 10,
        size: size(),
        side: rand() < 0.5 ? 'buy' : 'sell',
        time: at - 60,
      }
    }
  }
}
