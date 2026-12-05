import { describe, expect, it } from 'vitest'
import {
  applyEvent,
  createMarketState,
  type MarketEvent,
  type MarketState,
} from '../market/market-state.ts'
import {
  createRecording,
  marketsAt,
  playTo,
  record,
  recordingSpan,
  replayFrom,
} from './recording.ts'
import { decodeRecording, encodeRecording, RECORDING_FILE_VERSION } from './recording-file.ts'
import { events, realShaped, recordLive, seen, T0, TWO } from './test-events.ts'

describe('a Recording file', () => {
  it('round-trips a Recording exactly: every Playhead replays to the same state', async () => {
    const { live, recording } = recordLive(events(45))
    const saved = await decodeRecording(await encodeRecording(recording, live))
    expect(recordingSpan(saved.recording)).toEqual(recordingSpan(recording))
    const { start, end } = recordingSpan(recording)!
    for (const playhead of [start, start + 3_210, start + 10_000, start + 27_555, end]) {
      const fromFile = replayFrom(saved.recording, saved.history, playhead).state
      expect(seen(fromFile)).toEqual(seen(replayFrom(recording, live, playhead).state))
    }
    const played = replayFrom(saved.recording, saved.history, start)
    playTo(played, saved.recording, end)
    expect(seen(played.state)).toEqual(seen(live))
  })

  it('round-trips real-sized Book data: 40-bit outlier prices and sizes past 2^32', async () => {
    const { live, recording } = recordLive(realShaped(30))
    const saved = await decodeRecording(await encodeRecording(recording, live))
    const { start, end } = recordingSpan(recording)!
    for (const from of [start, start + 23_456]) {
      const fromFile = replayFrom(saved.recording, saved.history, from)
      playTo(fromFile, saved.recording, end)
      const original = replayFrom(recording, live, from)
      playTo(original, recording, end)
      expect(seen(fromFile.state)).toEqual(seen(original.state))
    }
    // Played from the start, the snapshot event's outlier asks come through whole.
    const replay = replayFrom(saved.recording, saved.history, start)
    expect(replay.state.markets['BTC-USD']!.book.asks.prices).toContain(3_791_701_958)
  })

  it('encodes the same bytes again from a loaded file', async () => {
    const { live, recording } = recordLive(events(30))
    const bytes = await encodeRecording(recording, live)
    const saved = await decodeRecording(bytes)
    expect(await encodeRecording(saved.recording, saved.history)).toEqual(bytes)
  })

  it('keeps the Candles built before the window, so a loaded file shows them as live did', async () => {
    const source = [...events(400, 10)]
    const { live, recording } = recordLive(source)
    const saved = await decodeRecording(await encodeRecording(recording, live))
    const { start, end } = recordingSpan(saved.recording)!
    expect(start).toBe(source.at(-1)!.receivedAt - 300_000)
    const replay = replayFrom(saved.recording, saved.history, start)
    playTo(replay, saved.recording, end)
    // Trades older than the window are gone from it; the Book and every Candle are as live.
    const shown = (state: MarketState) =>
      seen(state).markets.map((m) => [m.bids, m.asks, m.lastPrice, m.candles])
    expect(shown(replay.state)).toEqual(shown(live))
  })

  it('keeps rare events, Increments, backfilled Candles and a recorded Gap', async () => {
    const source: MarketEvent[] = [
      {
        kind: 'increments',
        receivedAt: T0,
        market: 'BTC-USD',
        increments: { price: '0.01', size: '0.00000001' },
      },
      {
        kind: 'backfill',
        receivedAt: T0,
        market: 'BTC-USD',
        candles: [{ start: T0 - 120_000, open: 10, high: 12, low: 9, close: 11, volume: 5 }],
      },
      ...events(25),
    ]
    source.push({ kind: 'stale', receivedAt: T0 + 25_500, reason: 'gap' })
    source.push({ kind: 'connection', receivedAt: T0 + 25_500, state: 'stale' })
    const { live, recording } = recordLive(source)
    const saved = await decodeRecording(await encodeRecording(recording, live))
    const replay = replayFrom(saved.recording, saved.history, T0 + 25_500)
    expect(seen(replay.state)).toEqual(seen(live))
    expect(replay.state.markets['BTC-USD']!.increments).toEqual(live.markets['BTC-USD']!.increments)
    expect(replay.state.connection).toBe('stale')
  })

  it('opens with a versioned header', async () => {
    const { live, recording } = recordLive(events(5))
    const bytes = await encodeRecording(recording, live)
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('LMVR')
    expect(new DataView(bytes.buffer, bytes.byteOffset).getUint16(4, true)).toBe(
      RECORDING_FILE_VERSION,
    )
  })

  it('lists its Markets, and replays a Market that joined part way as it was', async () => {
    const source: MarketEvent[] = [
      { kind: 'streams', receivedAt: T0, markets: ['BTC-USD', 'ETH-USD'] },
      ...events(25),
      { kind: 'streams', receivedAt: T0 + 25_001, markets: ['BTC-USD', 'ETH-USD', 'ADA-USD'] },
      {
        kind: 'book',
        seq: 1,
        receivedAt: T0 + 25_001,
        market: 'ADA-USD',
        snapshot: true,
        bids: [9_000, 4],
        asks: [9_002, 5],
      },
      { kind: 'heartbeat', seq: 2, receivedAt: T0 + 36_000, counter: 9 },
    ]
    const { live, recording } = recordLive(source)
    const saved = await decodeRecording(await encodeRecording(recording, live))
    expect(saved.markets).toEqual(['BTC-USD', 'ETH-USD', 'ADA-USD'])
    expect(RECORDING_FILE_VERSION).toBe(2)
    const at = (playhead: number) =>
      marketsAt(replayFrom(saved.recording, saved.history, playhead).state)
    expect(at(T0 + 10_000)).toEqual(['BTC-USD', 'ETH-USD'])
    expect(at(T0 + 30_000)).toEqual(['BTC-USD', 'ETH-USD', 'ADA-USD'])
  })

  it('reads a version 1 file as BTC-USD and ETH-USD, the two Markets it could hold', async () => {
    const { live, recording } = recordLive(events(15))
    const bytes = (await encodeRecording(recording, live)).slice()
    new DataView(bytes.buffer).setUint16(4, 1, true)
    const saved = await decodeRecording(bytes)
    expect(saved.markets).toEqual(['BTC-USD', 'ETH-USD'])
    const { end } = recordingSpan(saved.recording)!
    expect(seen(replayFrom(saved.recording, saved.history, end).state)).toEqual(seen(live))
  })

  it('refuses a file that is not a Recording, or one from a newer version', async () => {
    await expect(decodeRecording(new TextEncoder().encode('{"hello":1}'))).rejects.toThrow(
      /not a Recording/,
    )
    const { live, recording } = recordLive(events(5))
    const bytes = (await encodeRecording(recording, live)).slice()
    new DataView(bytes.buffer).setUint16(4, RECORDING_FILE_VERSION + 1, true)
    await expect(decodeRecording(bytes)).rejects.toThrow(/version/)
    await expect(decodeRecording(bytes.subarray(0, 40))).rejects.toThrow()
  })

  it('holds 5 minutes of both Markets at the measured load in under 10 MB', async () => {
    // docs/coinbase-feed.md: 1,700 Levels a second across both Markets (BTC-USD 920, ETH-USD
    // 770) in about 37 messages, and 66 Trades; prices walk and sizes vary, as live.
    const live = createMarketState()
    const recording = createRecording()
    let r = 11
    const rand = () => {
      r = (r * 1_103_515_245 + 12_345) % 2_147_483_648
      return r / 2_147_483_648
    }
    const take = (e: MarketEvent) => {
      record(recording, e, live)
      applyEvent(live, e)
    }
    const mid = { 'BTC-USD': 5_696_243, 'ETH-USD': 159_672 }
    let seq = 0
    for (const market of TWO) {
      const bids: number[] = []
      const asks: number[] = []
      for (let i = 1; i <= 5000; i += 1) {
        bids.push(mid[market] - i, Math.floor(rand() * 2e9))
        asks.push(mid[market] + i, Math.floor(rand() * 2e9))
      }
      take({ kind: 'book', seq, receivedAt: T0, market, snapshot: true, bids, asks })
    }
    for (let s = 0; s < 300; s += 1) {
      for (let m = 0; m < 37; m += 1) {
        const market = m < 20 ? 'BTC-USD' : 'ETH-USD'
        mid[market] += Math.round((rand() - 0.5) * 8)
        const bids: number[] = []
        const asks: number[] = []
        for (let l = 0; l < 46; l += 1) {
          const size = rand() < 0.3 ? 0 : Math.floor(rand() * 5e9)
          if (l % 2) bids.push(mid[market] - 1 - Math.floor(rand() * 400), size)
          else asks.push(mid[market] + 1 + Math.floor(rand() * 400), size)
        }
        seq += 1
        const receivedAt = T0 + s * 1000 + m * 27 + Math.floor(rand() * 20)
        take({ kind: 'book', seq, receivedAt, market, snapshot: false, bids, asks })
      }
      for (let t = 0; t < 66; t += 1) {
        const market = t % 2 ? 'BTC-USD' : 'ETH-USD'
        seq += 1
        const at = T0 + s * 1000 + t * 15
        take({
          kind: 'trade',
          seq,
          receivedAt: at,
          market,
          tradeId: 900_000_000 + seq,
          price: mid[market] + Math.round((rand() - 0.5) * 4),
          size: 1 + Math.floor(rand() * 1e8),
          side: rand() < 0.5 ? 'buy' : 'sell',
          time: at - 30 - Math.floor(rand() * 40),
        })
      }
    }
    const bytes = await encodeRecording(recording, live)
    expect(bytes.byteLength).toBeLessThan(10 * 1024 * 1024)
  })
})
