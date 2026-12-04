import { describe, expect, it } from 'vitest'
import type { MarketEvent } from '../feed/events.ts'
import {
  applyEvent,
  candlesOf,
  createMarketState,
  latestTrades,
  marketsIn,
  removeMarket,
} from './market-state.ts'

let seq = 0
function trade(market: 'BTC-USD' | 'ETH-USD', price: number, time: number): MarketEvent {
  seq += 1
  return {
    kind: 'trade',
    seq,
    receivedAt: time + 50,
    market,
    tradeId: seq,
    price,
    size: 1000,
    side: 'buy',
    time,
  }
}

describe('market state', () => {
  it('keeps each Market’s last price apart', () => {
    const state = createMarketState()
    applyEvent(state, trade('BTC-USD', 5696243, 1000))
    applyEvent(state, trade('ETH-USD', 159672, 1100))
    applyEvent(state, trade('BTC-USD', 5696250, 1200))
    expect(state.markets['BTC-USD']!.lastPrice).toBe(5696250)
    expect(state.markets['ETH-USD']!.lastPrice).toBe(159672)
  })

  it('keeps the last price of the latest Trade by exchange time, when an older one arrives late', () => {
    const state = createMarketState()
    applyEvent(state, trade('BTC-USD', 5696250, 2000))
    applyEvent(state, trade('BTC-USD', 5690000, 1500))
    expect(state.markets['BTC-USD']!.lastPrice).toBe(5696250)
  })

  it('starts offline and follows the Connection state the Feed names', () => {
    const state = createMarketState()
    expect(state.connection).toBe('offline')
    applyEvent(state, { kind: 'connection', receivedAt: 0, state: 'live' })
    expect(state.connection).toBe('live')
  })

  it('marks every Book Stale, counting Gaps, until each Market\u2019s own snapshot rebuilds it', () => {
    const state = createMarketState()
    const snapshot = (market: 'BTC-USD' | 'ETH-USD', whole = true): MarketEvent => ({
      kind: 'book',
      seq: 0,
      receivedAt: 0,
      market,
      snapshot: whole,
      bids: [100, 1],
      asks: [101, 1],
    })
    applyEvent(state, snapshot('BTC-USD'))
    applyEvent(state, snapshot('ETH-USD'))
    expect(state.markets['BTC-USD']!.book.stale).toBe(false)
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'gap' })
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'silence' })
    expect(state.gaps).toBe(1)
    expect(state.markets['BTC-USD']!.book.stale).toBe(true)
    expect(state.markets['ETH-USD']!.book.stale).toBe(true)
    // The Stale Book keeps its Levels to show, dimmed, until it is rebuilt.
    expect(state.markets['BTC-USD']!.book.bids.prices).toEqual([100])
    applyEvent(state, snapshot('BTC-USD', false))
    expect(state.markets['BTC-USD']!.book.stale).toBe(true)
    applyEvent(state, snapshot('BTC-USD'))
    expect(state.markets['BTC-USD']!.book.stale).toBe(false)
    expect(state.markets['ETH-USD']!.book.stale).toBe(true)
  })
})

describe('market state, as Markets come and go (spec #33)', () => {
  it('holds only the Markets it has had events for', () => {
    const state = createMarketState()
    expect(marketsIn(state)).toEqual([])
    applyEvent(state, trade('ETH-USD', 159672, 1000))
    expect(marketsIn(state)).toEqual(['ETH-USD'])
    expect(state.markets['BTC-USD']).toBeUndefined()
    expect(candlesOf(state, 'BTC-USD', '1m')).toEqual([])
    expect(latestTrades(state, 'BTC-USD', 5)).toEqual([])
  })

  it('drops a removed Market whole, so one that streams again starts empty', () => {
    const state = createMarketState()
    applyEvent(state, trade('BTC-USD', 5696243, 1000))
    applyEvent(state, trade('ETH-USD', 159672, 1100))
    removeMarket(state, 'BTC-USD')
    expect(marketsIn(state)).toEqual(['ETH-USD'])
    applyEvent(state, trade('BTC-USD', 5696300, 2000))
    expect(state.markets['BTC-USD']?.stats).toEqual({
      open: 5696300,
      high: 5696300,
      low: 5696300,
      volume: 1000,
    })
  })

  it('marks Stale the Books of the Markets it holds', () => {
    const state = createMarketState()
    applyEvent(state, trade('ETH-USD', 159672, 1000))
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'gap' })
    expect(state.markets['ETH-USD']?.book.stale).toBe(true)
    expect(marketsIn(state)).toEqual(['ETH-USD'])
  })
})

describe('market state, for the Markets on offer (ADR 0018)', () => {
  it('keeps the ticker figures of every Market, streamed or not, without holding the Market', () => {
    const state = createMarketState()
    applyEvent(state, {
      kind: 'ticker',
      seq: 0,
      receivedAt: 5,
      market: 'SOL-USD',
      price: 12137,
      change: 341,
      volume: 9,
      bid: 12136,
      ask: 12138,
    })
    expect(state.tickers['SOL-USD']).toEqual({
      price: 12137,
      change: 341,
      volume: 9,
      bid: 12136,
      ask: 12138,
    })
    expect(marketsIn(state)).toEqual([])
  })

  it('keeps each Market’s increments for when it streams, without holding the Market', () => {
    const state = createMarketState()
    const increments = { price: '0.0001', size: '0.1' }
    applyEvent(state, { kind: 'increments', receivedAt: 0, market: 'SUI-USD', increments })
    expect(marketsIn(state)).toEqual([])
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'joined', markets: ['SUI-USD'] })
    expect(state.markets['SUI-USD']?.increments).toEqual(increments)
  })

  it('knows which Markets stream their Book and Trades', () => {
    const state = createMarketState()
    expect(state.streamed).toEqual([])
    applyEvent(state, { kind: 'streams', receivedAt: 0, markets: ['BTC-USD', 'SOL-USD'] })
    expect(state.streamed).toEqual(['BTC-USD', 'SOL-USD'])
  })
})
