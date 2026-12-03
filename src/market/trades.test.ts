import { describe, expect, it } from 'vitest'
import type { MarketEvent, MarketId } from '../feed/events.ts'
import { applyEvent, createMarketState, latestTrades } from './market-state.ts'

let id = 0
function trade(
  price: number,
  size = 1,
  time = 0,
  market: MarketId = 'BTC-USD',
  side: 'buy' | 'sell' = 'buy',
): MarketEvent {
  id += 1
  return {
    kind: 'trade',
    seq: id,
    receivedAt: time,
    market,
    tradeId: String(1000 + id),
    price,
    size,
    side,
    time,
  }
}

describe('the Trades of a Market', () => {
  it('are read newest first, as many as asked for', () => {
    const state = createMarketState()
    for (const price of [100, 101, 102, 103]) applyEvent(state, trade(price))
    expect(latestTrades(state, 'BTC-USD', 3).map((t) => t.price)).toEqual([103, 102, 101])
    expect(latestTrades(state, 'ETH-USD', 3)).toEqual([])
  })

  it('keep only the newest 4,096, however many arrive', () => {
    const state = createMarketState()
    for (let i = 0; i < 5000; i += 1) applyEvent(state, trade(10_000 + i))
    const kept = latestTrades(state, 'BTC-USD', 10_000)
    expect(kept).toHaveLength(4096)
    expect(kept[0]!.price).toBe(14_999)
    expect(kept.at(-1)!.price).toBe(10_904)
  })

  it('go up when the taker bought and down when the taker sold, whatever the price did', () => {
    // Coinbase's `side` is the maker's (docs/coinbase-feed.md): a SELL maker means the taker bought.
    const state = createMarketState()
    applyEvent(state, trade(100, 1, 0, 'BTC-USD', 'sell'))
    applyEvent(state, trade(99, 1, 0, 'BTC-USD', 'sell'))
    applyEvent(state, trade(101, 1, 0, 'BTC-USD', 'buy'))
    applyEvent(state, trade(101, 1, 0, 'BTC-USD', 'sell'))
    expect(latestTrades(state, 'BTC-USD', 4).map((t) => t.direction)).toEqual([
      'up',
      'down',
      'up',
      'up',
    ])
  })

  it('ignore a Trade they already hold, as a resubscribe’s snapshot sends it again', () => {
    const state = createMarketState()
    const first = trade(100)
    const second = trade(101)
    applyEvent(state, first)
    applyEvent(state, second)
    applyEvent(state, first)
    applyEvent(state, second)
    expect(latestTrades(state, 'BTC-USD', 10).map((t) => t.price)).toEqual([101, 100])
  })
})
