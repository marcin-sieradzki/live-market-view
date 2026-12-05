import { describe, expect, it } from 'vitest'
import { topLevels } from '../market/book.ts'
import { applyEvent, createMarketState, type MarketEvent } from '../market/market-state.ts'
import {
  createRecording,
  marketsAt,
  playTo,
  record,
  recordedMarkets,
  recordingBytes,
  recordingSpan,
  replayFrom,
} from './recording.ts'
import { events, realShaped, recordLive, seen, T0, TWO } from './test-events.ts'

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
    expect(replay.state.markets['BTC-USD']!.book.stale).toBe(false)
    playTo(replay, recording, gapAt)
    expect(replay.state.connection).toBe('stale')
    expect(replay.state.markets['BTC-USD']!.book.stale).toBe(true)
    expect(replay.state.gaps).toBe(1)
    const later = replayFrom(recording, live, T0 + 35_000).state
    expect([later.connection, later.markets['ETH-USD']!.book.stale, later.gaps]).toEqual([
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
    const kept = topLevels(replay.state.markets['BTC-USD']!.book.bids, 2000)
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
    for (const market of TWO) {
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
          market: TWO[m % 2]!,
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
          market: TWO[t % 2]!,
          tradeId: seq,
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

describe('a Recording whose Markets come and go (spec #33)', () => {
  /** BTC-USD from the start; ETH-USD only from `joinsAt`, as a Market opened later would. */
  const joining = (joinsAt: number) =>
    [...events(40)].filter(
      (e) => !('market' in e) || e.market === 'BTC-USD' || e.receivedAt >= joinsAt,
    )

  it('replays a Market that joined after the window began as live showed it, from any Playhead', () => {
    const joinsAt = T0 + 15_000
    const source = joining(joinsAt)
    // The Market joins with a snapshot of its Book, as the Feed sends one first.
    const at = source.findIndex((e) => e.receivedAt >= joinsAt)
    source.splice(at, 0, {
      kind: 'book',
      seq: 0,
      receivedAt: joinsAt,
      market: 'ETH-USD',
      snapshot: true,
      bids: [159_600, 10],
      asks: [159_700, 20],
    })
    const { live, recording } = recordLive(source)
    const { start, end } = recordingSpan(recording)!
    for (const playhead of [start + 5_000, joinsAt - 1, joinsAt, start + 27_000, end]) {
      const reference = createMarketState()
      for (const event of source) if (event.receivedAt <= playhead) applyEvent(reference, event)
      expect(seen(replayFrom(recording, live, playhead).state)).toEqual(seen(reference))
    }
    const before = replayFrom(recording, live, joinsAt - 1).state
    expect(before.markets['ETH-USD']).toBeUndefined()
  })

  /** BTC-USD throughout; SOL-USD streamed from 12 s to 31 s, as a tab opened and closed. */
  function comingAndGoing(): MarketEvent[] {
    const source: MarketEvent[] = [
      { kind: 'streams', receivedAt: T0, markets: ['BTC-USD'] },
      ...[...events(40)].filter((e) => !('market' in e) || e.market === 'BTC-USD'),
    ]
    const insert = (event: MarketEvent) => {
      const at = source.findIndex((e) => e.receivedAt > event.receivedAt)
      source.splice(at < 0 ? source.length : at, 0, event)
    }
    insert({ kind: 'streams', receivedAt: T0 + 12_000, markets: ['BTC-USD', 'SOL-USD'] })
    insert({
      kind: 'book',
      seq: 1,
      receivedAt: T0 + 12_000,
      market: 'SOL-USD',
      snapshot: true,
      bids: [14_000, 50],
      asks: [14_001, 70],
    })
    for (let k = 1; k <= 18; k += 1) {
      insert({
        kind: 'trade',
        seq: 1 + k,
        receivedAt: T0 + 12_000 + k * 1000,
        market: 'SOL-USD',
        tradeId: 900 + k,
        price: 14_000 + k,
        size: 3,
        side: 'buy',
        time: T0 + 12_000 + k * 1000 - 30,
      })
    }
    insert({ kind: 'streams', receivedAt: T0 + 31_000, markets: ['BTC-USD'] })
    return source
  }

  it('says which Markets the Recording holds at each Playhead, also when seeking', () => {
    const { live, recording } = recordLive(comingAndGoing())
    const { start, end } = recordingSpan(recording)!
    expect(marketsAt(replayFrom(recording, live, start + 5_000).state)).toEqual(['BTC-USD'])
    expect(marketsAt(replayFrom(recording, live, T0 + 20_000).state)).toEqual([
      'BTC-USD',
      'SOL-USD',
    ])
    expect(marketsAt(replayFrom(recording, live, end).state)).toEqual(['BTC-USD'])
    // Played rather than sought, the set changes as it did live.
    const played = replayFrom(recording, live, start)
    playTo(played, recording, T0 + 12_000)
    expect(marketsAt(played.state)).toEqual(['BTC-USD', 'SOL-USD'])
    playTo(played, recording, T0 + 31_000)
    expect(marketsAt(played.state)).toEqual(['BTC-USD'])
  })

  it('seeks each Market to the Playhead: a Market streamed for a while replays as live had it', () => {
    const source = comingAndGoing()
    const { live, recording } = recordLive(source)
    for (const playhead of [T0 + 11_999, T0 + 12_000, T0 + 21_500, T0 + 35_000]) {
      const reference = createMarketState()
      for (const event of source) if (event.receivedAt <= playhead) applyEvent(reference, event)
      expect(seen(replayFrom(recording, live, playhead).state)).toEqual(seen(reference))
    }
  })

  it('lists every Market it recorded, in the order Markets are offered', () => {
    const { recording } = recordLive(comingAndGoing())
    expect(recordedMarkets(recording)).toEqual(['BTC-USD', 'SOL-USD'])
  })

  it('counts the Markets it holds when it recorded no streamed set, as older Recordings did', () => {
    const { live, recording } = recordLive(events(15))
    expect(marketsAt(replayFrom(recording, live, T0 + 5_000).state)).toEqual(['BTC-USD', 'ETH-USD'])
    expect(recordedMarkets(recording)).toEqual(['BTC-USD', 'ETH-USD'])
  })
})
