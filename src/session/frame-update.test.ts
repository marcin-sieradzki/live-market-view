import { describe, expect, it } from 'vitest'
import { applyEvent, createMarketState, type MarketEvent } from '../market/market-state.ts'
import { createFrameUpdater } from './frame-update.ts'

let seq = 0
function trade(market: 'BTC-USD' | 'ETH-USD', price: number, time: number): MarketEvent {
  seq += 1
  return {
    kind: 'trade',
    seq,
    receivedAt: time,
    market,
    tradeId: String(seq),
    price,
    size: 500,
    side: 'sell',
    time,
  }
}

describe('the Frame update', () => {
  it('sends the new Trades and the last price of the Market that changed, and nothing for the other', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('BTC-USD', 100, 1))
    applyEvent(state, trade('BTC-USD', 101, 2))
    const update = updater.take(state)
    expect(Object.keys(update?.markets ?? {})).toEqual(['BTC-USD'])
    expect(update).toMatchObject({
      markets: {
        'BTC-USD': {
          lastPrice: 101,
          trades: [
            { price: 100, size: 500, side: 'sell', time: 1 },
            { price: 101, size: 500, side: 'sell', time: 2 },
          ],
        },
      },
    })
  })

  it('is empty when nothing changed since the last Frame', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('ETH-USD', 100, 1))
    updater.take(state)
    expect(updater.take(state)).toBeNull()
  })

  it('sends only the Trades since the last Frame, never the ones already sent', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('ETH-USD', 100, 1))
    updater.take(state)
    applyEvent(state, trade('ETH-USD', 99, 2))
    expect(updater.take(state)?.markets['ETH-USD']?.trades).toEqual([
      { price: 99, size: 500, side: 'sell', time: 2 },
    ])
  })

  it('sends a Market’s increments and the Connection state once, when they change', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'ETH-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    applyEvent(state, { kind: 'connection', receivedAt: 0, state: 'live' })
    expect(updater.take(state)).toEqual({
      connection: 'live',
      markets: { 'ETH-USD': { increments: { price: '0.01', size: '0.00000001' }, trades: [] } },
    })
    expect(updater.take(state)).toBeNull()
  })

  it('after a long pause (a hidden tab) sends one update with only as many Trades as are kept', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    for (let i = 0; i < 5000; i += 1) applyEvent(state, trade('BTC-USD', 1000 + i, i))
    const trades = updater.take(state)?.markets['BTC-USD']?.trades ?? []
    expect(trades).toHaveLength(4096)
    expect(trades.at(-1)).toEqual({ price: 5999, size: 500, side: 'sell', time: 4999 })
    expect(updater.take(state)).toBeNull()
  })
})

describe('the Frame update’s Candles', () => {
  const T = Date.UTC(2026, 11, 3, 6, 48, 0)
  const at = (price: number, time: number) => trade('BTC-USD', price, T + time)

  it('sends the Candles appended since the last Frame plus the forming one, never the older ones', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, at(100, 100))
    applyEvent(state, at(101, 1_100))
    expect(updater.take(state)?.markets['BTC-USD']?.candles?.['1s']).toEqual([
      { start: T, open: 100, high: 100, low: 100, close: 100, volume: 500 },
      { start: T + 1000, open: 101, high: 101, low: 101, close: 101, volume: 500 },
    ])
    applyEvent(state, at(103, 1_900))
    applyEvent(state, at(99, 2_200))
    expect(updater.take(state)?.markets['BTC-USD']?.candles?.['1s']).toEqual([
      { start: T + 1000, open: 101, high: 103, low: 101, close: 103, volume: 1000 },
      { start: T + 2000, open: 99, high: 99, low: 99, close: 99, volume: 500 },
    ])
  })

  it('sends only the Intervals whose Candles changed', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, at(100, 100))
    updater.take(state)
    applyEvent(state, {
      kind: 'backfill',
      receivedAt: 0,
      market: 'BTC-USD',
      candles: [{ start: T - 60_000, open: 90, high: 95, low: 85, close: 92, volume: 7 }],
    })
    const candles = updater.take(state)?.markets['BTC-USD']?.candles
    expect(Object.keys(candles ?? {})).toEqual(['1m'])
  })

  it('resends a Candle a late Trade changed, from that Candle on', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, at(100, 100))
    applyEvent(state, at(101, 1_100))
    applyEvent(state, at(102, 2_100))
    updater.take(state)
    applyEvent(state, at(90, 900)) // late, into the first Candle
    expect(
      updater.take(state)?.markets['BTC-USD']?.candles?.['1s']?.map((c) => [c.start, c.low]),
    ).toEqual([
      [T, 90],
      [T + 1000, 101],
      [T + 2000, 102],
    ])
  })
})
