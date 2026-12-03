import { describe, expect, it } from 'vitest'
import type { MarketEvent } from '../feed/events.ts'
import { applyEvent, createMarketState } from './market-state.ts'

let seq = 0
function trade(market: 'BTC-USD' | 'ETH-USD', price: number, time: number): MarketEvent {
  seq += 1
  return {
    kind: 'trade',
    seq,
    receivedAt: time + 50,
    market,
    tradeId: String(seq),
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
    expect(state.markets['BTC-USD'].lastPrice).toBe(5696250)
    expect(state.markets['ETH-USD'].lastPrice).toBe(159672)
  })

  it('keeps the last price of the latest Trade by exchange time, when an older one arrives late', () => {
    const state = createMarketState()
    applyEvent(state, trade('BTC-USD', 5696250, 2000))
    applyEvent(state, trade('BTC-USD', 5690000, 1500))
    expect(state.markets['BTC-USD'].lastPrice).toBe(5696250)
  })

  it('starts offline and follows the Connection state the Feed names', () => {
    const state = createMarketState()
    expect(state.connection).toBe('offline')
    applyEvent(state, { kind: 'connection', receivedAt: 0, state: 'live' })
    expect(state.connection).toBe('live')
  })
})
