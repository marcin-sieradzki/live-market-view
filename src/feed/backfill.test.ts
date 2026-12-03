import { describe, expect, it } from 'vitest'
import { loadBackfill } from './backfill.ts'
import type { MarketEvent } from './events.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'

// 2026-12-03 06:48:00 UTC in seconds, as the Exchange API states Candle times.
const NOW = 1796280480
const json = (rows: unknown) => new Response(JSON.stringify(rows))

describe('the 1m backfill from the Exchange API', () => {
  it('turns a page of rows, newest first, into Candles in ticks and size units, oldest first', async () => {
    const events: MarketEvent[] = []
    await loadBackfill({
      market: 'BTC-USD',
      increments: FALLBACK_INCREMENTS['BTC-USD'],
      pages: 1,
      now: () => 7,
      fetcher: async () =>
        json([
          [NOW, 56950.12, 56990.5, 56960, 56970.01, 12.34567891],
          [NOW - 60, 56900, 56961.1, 56910.99, 56960, 0.0000001],
        ]),
      onEvent: (event) => events.push(event),
    })
    expect(events).toEqual([
      {
        kind: 'backfill',
        receivedAt: 7,
        market: 'BTC-USD',
        candles: [
          {
            start: (NOW - 60) * 1000,
            open: 5691099,
            high: 5696110,
            low: 5690000,
            close: 5696000,
            volume: 10,
          },
          {
            start: NOW * 1000,
            open: 5696000,
            high: 5699050,
            low: 5695012,
            close: 5697001,
            volume: 1234567891,
          },
        ],
      },
    ])
  })

  it('pages back with start and end before the oldest Candle so far, one event per page', async () => {
    const asked: string[] = []
    const events: MarketEvent[] = []
    const row = (t: number) => [t, 1, 1, 1, 1, 1]
    await loadBackfill({
      market: 'ETH-USD',
      increments: FALLBACK_INCREMENTS['ETH-USD'],
      pages: 3,
      now: () => 0,
      fetcher: async (url) => {
        asked.push(String(url))
        return asked.length === 1 ? json([row(NOW), row(NOW - 60)]) : json([row(NOW - 120)])
      },
      onEvent: (event) => events.push(event),
    })
    expect(asked).toEqual([
      'https://api.exchange.coinbase.com/products/ETH-USD/candles?granularity=60',
      'https://api.exchange.coinbase.com/products/ETH-USD/candles?granularity=60&start=2026-12-03T01:47:00.000Z&end=2026-12-03T06:46:00.000Z',
      'https://api.exchange.coinbase.com/products/ETH-USD/candles?granularity=60&start=2026-12-03T01:46:00.000Z&end=2026-12-03T06:45:00.000Z',
    ])
    expect(events).toHaveLength(3)
  })

  it('stops quietly at an error, an empty page or nonsense, keeping what it had', async () => {
    const events: MarketEvent[] = []
    let calls = 0
    await loadBackfill({
      market: 'BTC-USD',
      increments: FALLBACK_INCREMENTS['BTC-USD'],
      pages: 5,
      now: () => 0,
      fetcher: async () => {
        calls += 1
        if (calls === 1) return json([[NOW, 1, 1, 1, 1, 1]])
        return new Response('{"message":"rate limited"}', { status: 429 })
      },
      onEvent: (event) => events.push(event),
    })
    expect(calls).toBe(2)
    expect(events).toHaveLength(1)

    for (const answer of [json([]), json({ message: 'x' }), json([['x']])]) {
      const none: MarketEvent[] = []
      await loadBackfill({
        market: 'BTC-USD',
        increments: FALLBACK_INCREMENTS['BTC-USD'],
        pages: 2,
        now: () => 0,
        fetcher: async () => answer.clone(),
        onEvent: (event) => none.push(event),
      })
      expect(none).toEqual([])
    }
    const thrown: MarketEvent[] = []
    await loadBackfill({
      market: 'BTC-USD',
      increments: FALLBACK_INCREMENTS['BTC-USD'],
      pages: 2,
      now: () => 0,
      fetcher: async () => {
        throw new TypeError('Failed to fetch')
      },
      onEvent: (event) => thrown.push(event),
    })
    expect(thrown).toEqual([])
  })
})
