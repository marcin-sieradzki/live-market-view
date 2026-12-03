import { describe, expect, it } from 'vitest'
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
import {
  createRecording,
  playTo,
  record,
  recordingBytes,
  recordingSpan,
  replayFrom,
  type Recording,
} from './recording.ts'

// 2026-12-03 06:48:00 UTC.
const T0 = 1_796_280_480_000

/** A deterministic stand-in for the Feed: a Book snapshot per Market, then updates and Trades. */
function* events(seconds: number, perSecond = 20, start = T0): Generator<MarketEvent> {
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

function recordLive(source: Iterable<MarketEvent>): { live: MarketState; recording: Recording } {
  const live = createMarketState()
  const recording = createRecording()
  for (const event of source) {
    record(recording, event, live)
    applyEvent(live, event)
  }
  return { live, recording }
}

/** What a person can see of a state: Book, Candles, Trades, last price and Connection state. */
function seen(state: MarketState, levels = 1000) {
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

describe('Replay of a Recording', () => {
  it('gives the same Book, Trades and Candles as live for the same events', () => {
    const { live, recording } = recordLive(events(45))
    const span = recordingSpan(recording)!
    const replay = replayFrom(recording, live, span.start)
    playTo(replay, recording, span.end)
    expect(seen(replay.state)).toEqual(seen(live))
    expect(seen(replay.state).markets[0]!.candles[0]!.length).toBeGreaterThan(40)
  })

  it('seeking to any Playhead gives the same state as playing up to it', () => {
    const { live, recording } = recordLive(events(45))
    const { start } = recordingSpan(recording)!
    for (const playhead of [start, start + 3_210, start + 10_000, start + 27_555, start + 44_999]) {
      const played = replayFrom(recording, live, start)
      playTo(played, recording, playhead)
      const sought = replayFrom(recording, live, playhead)
      expect(seen(sought.state)).toEqual(seen(played.state))
    }
  })

  it('plays forward from a seek the same as from the start', () => {
    const { live, recording } = recordLive(events(30))
    const { start, end } = recordingSpan(recording)!
    const sought = replayFrom(recording, live, start + 12_345)
    playTo(sought, recording, end)
    expect(seen(sought.state)).toEqual(seen(live))
  })

  it('stops at the Playhead: nothing received after it is shown', () => {
    const { live, recording } = recordLive(events(20))
    const { start } = recordingSpan(recording)!
    const reference = createMarketState()
    for (const event of events(20))
      if (event.receivedAt <= start + 7_500) applyEvent(reference, event)
    const replay = replayFrom(recording, live, start)
    playTo(replay, recording, start + 7_500)
    expect(seen(replay.state)).toEqual(seen(reference))
  })

  it('shows a Gap recorded live as Stale, also when seeking past it from a later Snapshot', () => {
    const source = [...events(40)]
    const gapAt = T0 + 15_000
    const at = source.findIndex((e) => e.receivedAt > gapAt)
    source.splice(
      at,
      0,
      { kind: 'stale', receivedAt: gapAt, reason: 'gap' },
      { kind: 'connection', receivedAt: gapAt, state: 'stale' },
    )
    const { live, recording } = recordLive(source)
    const replay = replayFrom(recording, live, T0)
    playTo(replay, recording, gapAt - 1)
    expect(replay.state.connection).toBe('live')
    expect(replay.state.markets['BTC-USD'].book.stale).toBe(false)
    playTo(replay, recording, gapAt)
    expect(replay.state.connection).toBe('stale')
    expect(replay.state.markets['BTC-USD'].book.stale).toBe(true)
    expect(replay.state.gaps).toBe(1)
    const later = replayFrom(recording, live, T0 + 35_000).state
    expect([later.connection, later.markets['ETH-USD'].book.stale, later.gaps]).toEqual([
      'stale',
      true,
      1,
    ])
  })
})

describe('the Recording’s window', () => {
  it('drops events older than 5 minutes but keeps a Snapshot to start from', () => {
    const source = [...events(400, 10)]
    const { live, recording } = recordLive(source)
    const end = source.at(-1)!.receivedAt
    expect(recordingSpan(recording)).toEqual({ start: end - 300_000, end })
    // The Book at the window's start, from a state that saw every event up to it.
    const reference = createMarketState()
    for (const event of source) if (event.receivedAt <= end - 300_000) applyEvent(reference, event)
    const replay = replayFrom(recording, live, end - 300_000)
    expect(seen(replay.state).markets.map((m) => [m.bids, m.asks, m.lastPrice])).toEqual(
      seen(reference).markets.map((m) => [m.bids, m.asks, m.lastPrice]),
    )
    // Played to the end, it is live again, Candles included.
    playTo(replay, recording, end)
    expect(seen(replay.state).markets.map((m) => m.candles)).toEqual(
      seen(live).markets.map((m) => m.candles),
    )
  })

  it('keeps the nearest 1,000 Levels per side in a Snapshot', () => {
    const live = createMarketState()
    const recording = createRecording()
    const bids: number[] = []
    for (let i = 1; i <= 1500; i += 1) bids.push(100_000 - i, i)
    const book: MarketEvent = {
      kind: 'book',
      seq: 1,
      receivedAt: T0,
      market: 'BTC-USD',
      snapshot: true,
      bids,
      asks: [100_001, 5],
    }
    record(recording, book, live)
    applyEvent(live, book)
    const later: MarketEvent = { kind: 'heartbeat', seq: 2, receivedAt: T0 + 10_000, counter: 1 }
    record(recording, later, live)
    const replay = replayFrom(recording, live, T0 + 10_000)
    const kept = topLevels(replay.state.markets['BTC-USD'].book.bids, 2000)
    expect(kept).toHaveLength(1000)
    expect(kept[0]).toEqual({ price: 99_999, size: 1 })
    expect(kept.at(-1)).toEqual({ price: 99_000, size: 1000 })
  })

  it('holds 5 minutes of the measured load (1,700 Levels and 66 Trades a second) in under 10 MB', () => {
    const live = createMarketState()
    const recording = createRecording()
    let seq = 0
    const bids: number[] = []
    const asks: number[] = []
    for (let i = 1; i <= 5000; i += 1) {
      bids.push(5_000_000 - i, i)
      asks.push(5_000_000 + i, i)
    }
    for (const market of MARKETS) {
      const e: MarketEvent = {
        kind: 'book',
        seq,
        receivedAt: T0,
        market,
        snapshot: true,
        bids,
        asks,
      }
      record(recording, e, live)
      applyEvent(live, e)
    }
    // Per second: 37 book messages carrying 1,700 Levels, and 66 Trades.
    for (let s = 0; s < 300; s += 1) {
      for (let m = 0; m < 37; m += 1) {
        const pairs: number[] = []
        for (let l = 0; l < 46; l += 1) pairs.push(5_000_000 - 1 - ((m * 46 + l) % 4000), 123_456)
        seq += 1
        const e: MarketEvent = {
          kind: 'book',
          seq,
          receivedAt: T0 + s * 1000 + m * 27,
          market: MARKETS[m % 2]!,
          snapshot: false,
          bids: pairs,
          asks: [],
        }
        record(recording, e, live)
        applyEvent(live, e)
      }
      for (let t = 0; t < 66; t += 1) {
        seq += 1
        const at = T0 + s * 1000 + t * 15
        const e: MarketEvent = {
          kind: 'trade',
          seq,
          receivedAt: at,
          market: MARKETS[t % 2]!,
          tradeId: String(seq),
          price: 5_000_000,
          size: 7_000,
          side: 'buy',
          time: at - 50,
        }
        record(recording, e, live)
        applyEvent(live, e)
      }
    }
    expect(recordingBytes(recording)).toBeLessThan(10_000_000)
  })
})

describe('Replay of real-sized Book data', () => {
  /** BTC-USD at about 56,150.00 in 0.01 ticks, a 36,000-Level snapshot, sizes up to 50 BTC. */
  function* realShaped(seconds: number): Generator<MarketEvent> {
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
          tradeId: String(1_155_430_937 + k),
          price: mid + Math.floor(rand() * 20) - 10,
          size: size(),
          side: rand() < 0.5 ? 'buy' : 'sell',
          time: at - 60,
        }
      }
    }
  }

  it('gives the same Book and Candles as live, from the start and from a seek', () => {
    const { live, recording } = recordLive(realShaped(50))
    const { start, end } = recordingSpan(recording)!
    for (const from of [start, start + 23_456, start + 41_000]) {
      const replay = replayFrom(recording, live, from)
      playTo(replay, recording, end)
      expect(seen(replay.state)).toEqual(seen(live))
    }
  })
})
