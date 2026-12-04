import { describe, expect, it } from 'vitest'
import type { MarketEvent, MarketId } from '../feed/events.ts'
import { applyEvent, createMarketState, marketOf } from './market-state.ts'

let id = 0
function trade(price: number, size: number, time: number, market: MarketId = 'BTC-USD') {
  id += 1
  const event: MarketEvent = {
    kind: 'trade',
    seq: id,
    receivedAt: time + 40,
    market,
    tradeId: 5000 + id,
    price,
    size,
    side: 'sell',
    time,
  }
  return event
}

describe('the Session stats of a Market', () => {
  it('are empty before the first Trade', () => {
    expect(marketOf(createMarketState(), 'BTC-USD').stats).toEqual({
      open: null,
      high: null,
      low: null,
      volume: 0,
    })
  })

  it('open at the first Trade, then follow the high, the low and the volume of every Trade', () => {
    const state = createMarketState()
    for (const [price, size, time] of [
      [5000, 3, 10],
      [5040, 2, 20],
      [4990, 5, 30],
      [5010, 1, 40],
    ] as const) {
      applyEvent(state, trade(price, size, time))
    }
    expect(state.markets['BTC-USD']!.stats).toEqual({
      open: 5000,
      high: 5040,
      low: 4990,
      volume: 11,
    })
    expect(state.markets['BTC-USD']!.lastPrice).toBe(5010)
    expect(state.markets['ETH-USD']).toBeUndefined()
  })

  it('open at the earliest Trade by exchange time, when one arrives late', () => {
    const state = createMarketState()
    applyEvent(state, trade(5000, 1, 200))
    applyEvent(state, trade(4900, 1, 100))
    expect(state.markets['BTC-USD']!.stats.open).toBe(4900)
  })

  it('count a Trade sent again after a resubscribe once', () => {
    const state = createMarketState()
    const again = trade(5000, 7, 10)
    applyEvent(state, again)
    applyEvent(state, again)
    expect(state.markets['BTC-USD']!.stats.volume).toBe(7)
  })
})
