import { topLevels } from '../market/book.ts'
import {
  applyEvent,
  candlesOf,
  createMarketState,
  INTERVALS,
  MARKETS,
  type MarketEvent,
  type MarketId,
  type MarketState,
} from '../market/market-state.ts'
import { tradesSince } from '../market/trade-ring.ts'
import { createRecording, record, type Recording } from './recording.ts'

/** Saved events for the Session's tests (seam 3): no test reaches Coinbase (ADR 0008). */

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
  const mid: Record<MarketId, number> = { 'BTC-USD': 5_696_243, 'ETH-USD': 159_672 }
  yield { kind: 'connection', receivedAt: start, state: 'live' }
  for (const market of MARKETS) {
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
    const market = MARKETS[k % 2]!
    mid[market] += Math.round((rand() - 0.5) * 6)
    seq += 1
    if (k % 3 === 0) {
      yield {
        kind: 'trade',
        seq,
        receivedAt: at,
        market,
        tradeId: String(seq),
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
    markets: MARKETS.map((market) => {
      const data = state.markets[market]
      return {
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
