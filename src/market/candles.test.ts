import { describe, expect, it } from 'vitest'
import type { MarketEvent } from '../feed/events.ts'
import { applyEvent, candlesOf, createMarketState } from './market-state.ts'

let seq = 0
function trade(
  price: number,
  size: number,
  time: number,
  market: 'BTC-USD' | 'ETH-USD' = 'BTC-USD',
): MarketEvent {
  seq += 1
  return {
    kind: 'trade',
    seq,
    receivedAt: time + 80,
    market,
    tradeId: String(seq),
    price,
    size,
    side: 'buy',
    time,
  }
}

// 2026-12-03 06:48:00 UTC, a whole minute.
const T = 1_796_280_480_000

describe('Candles built from Trades', () => {
  it('open, high, low, close and volume per 1s Interval, a new Candle at each boundary', () => {
    const state = createMarketState()
    applyEvent(state, trade(100, 5, T + 100))
    applyEvent(state, trade(104, 1, T + 400))
    applyEvent(state, trade(98, 2, T + 999))
    applyEvent(state, trade(101, 3, T + 1000))
    expect(candlesOf(state, 'BTC-USD', '1s')).toEqual([
      { start: T, open: 100, high: 104, low: 98, close: 98, volume: 8 },
      { start: T + 1000, open: 101, high: 101, low: 101, close: 101, volume: 3 },
    ])
  })

  it('the same Trades make one 5s, 30s and 1m Candle each, and skip empty Intervals', () => {
    const state = createMarketState()
    applyEvent(state, trade(100, 5, T + 100))
    applyEvent(state, trade(110, 1, T + 4_900))
    applyEvent(state, trade(90, 2, T + 12_000))
    const all = { start: T, open: 100, high: 110, low: 90, close: 90, volume: 8 }
    expect(candlesOf(state, 'BTC-USD', '5s')).toEqual([
      { start: T, open: 100, high: 110, low: 100, close: 110, volume: 6 },
      { start: T + 10_000, open: 90, high: 90, low: 90, close: 90, volume: 2 },
    ])
    expect(candlesOf(state, 'BTC-USD', '30s')).toEqual([all])
    expect(candlesOf(state, 'BTC-USD', '1m')).toEqual([all])
    expect(candlesOf(state, 'ETH-USD', '1m')).toEqual([])
  })

  it('places a late Trade by its exchange time: into its own Candle, keeping open and close in time order', () => {
    const state = createMarketState()
    applyEvent(state, trade(100, 1, T + 200))
    applyEvent(state, trade(105, 1, T + 1_500))
    applyEvent(state, trade(95, 1, T + 100)) // arrives late, belongs before the first
    applyEvent(state, trade(103, 1, T + 3_200))
    applyEvent(state, trade(99, 1, T + 2_100)) // late, into an Interval that had no Trades
    expect(candlesOf(state, 'BTC-USD', '1s')).toEqual([
      { start: T, open: 95, high: 100, low: 95, close: 100, volume: 2 },
      { start: T + 1_000, open: 105, high: 105, low: 105, close: 105, volume: 1 },
      { start: T + 2_000, open: 99, high: 99, low: 99, close: 99, volume: 1 },
      { start: T + 3_000, open: 103, high: 103, low: 103, close: 103, volume: 1 },
    ])
  })

  it('keeps a fixed number of Candles per Interval, dropping the oldest', () => {
    const state = createMarketState()
    for (let i = 0; i < 5000; i += 1) applyEvent(state, trade(100 + i, 1, T + i * 1000))
    const candles = candlesOf(state, 'BTC-USD', '1s')
    expect(candles).toHaveLength(4096)
    expect(candles[0]?.start).toBe(T + 904_000)
    expect(candles.at(-1)?.close).toBe(5099)
  })
})

describe('1m Candles backfilled from the exchange', () => {
  const backfill = (candles: { start: number; price: number }[]): MarketEvent => ({
    kind: 'backfill',
    receivedAt: 0,
    market: 'BTC-USD',
    candles: candles.map(({ start, price }) => ({
      start,
      open: price,
      high: price + 5,
      low: price - 5,
      close: price + 1,
      volume: 1000,
    })),
  })

  it('come before the Trades’ own Candles, in time order, whatever order the pages arrive in', () => {
    const state = createMarketState()
    applyEvent(state, trade(200, 7, T + 120_500))
    applyEvent(
      state,
      backfill([
        { start: T + 60_000, price: 150 },
        { start: T, price: 140 },
      ]),
    )
    applyEvent(state, backfill([{ start: T - 60_000, price: 130 }]))
    expect(candlesOf(state, 'BTC-USD', '1m').map((c) => [c.start, c.open, c.volume])).toEqual([
      [T - 60_000, 130, 1000],
      [T, 140, 1000],
      [T + 60_000, 150, 1000],
      [T + 120_000, 200, 7],
    ])
    expect(candlesOf(state, 'BTC-USD', '1s')).toHaveLength(1)
  })

  it('give way to the Trades for the minutes the Trades cover, so no Trade counts twice', () => {
    const state = createMarketState()
    applyEvent(
      state,
      backfill([
        { start: T + 60_000, price: 150 },
        { start: T, price: 140 },
      ]),
    )
    applyEvent(state, trade(200, 7, T + 60_500))
    applyEvent(state, backfill([{ start: T + 60_000, price: 150 }])) // a page repeated late
    expect(candlesOf(state, 'BTC-USD', '1m').map((c) => [c.start, c.open, c.volume])).toEqual([
      [T, 140, 1000],
      [T + 60_000, 200, 7],
    ])
  })

  it('do not set the last price', () => {
    const state = createMarketState()
    applyEvent(state, backfill([{ start: T, price: 140 }]))
    expect(state.markets['BTC-USD'].lastPrice).toBeNull()
  })
})
