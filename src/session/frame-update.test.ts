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
    expect(updater.take(state)).toEqual({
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

  it('sends the top 16 Levels of each side as rows, best first, the first time', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    const bids: number[] = []
    const asks: number[] = []
    for (let i = 0; i < 40; i += 1) bids.push(1000 - i, 1 + i)
    for (let i = 0; i < 3; i += 1) asks.push(1001 + i, 7)
    applyEvent(state, book('BTC-USD', true, bids, asks))
    const change = updater.take(state)?.markets['BTC-USD']?.book
    expect(change?.bids).toHaveLength(16)
    expect(change?.bids[0]).toEqual({ row: 0, price: 1000, size: 1 })
    expect(change?.bids[15]).toEqual({ row: 15, price: 985, size: 16 })
    expect(change?.asks).toEqual([
      { row: 0, price: 1001, size: 7 },
      { row: 1, price: 1002, size: 7 },
      { row: 2, price: 1003, size: 7 },
    ])
  })

  it('sends only the rows whose Level changed since the last Frame', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, book('ETH-USD', true, [100, 1, 99, 1, 98, 1], [101, 1, 102, 1, 103, 1]))
    updater.take(state)
    // A size change on the third bid and a change far below the top 16 that nobody sees.
    applyEvent(state, book('ETH-USD', false, [98, 5], []))
    expect(updater.take(state)?.markets['ETH-USD']?.book).toEqual({
      bids: [{ row: 2, price: 98, size: 5 }],
      asks: [],
    })
  })

  it('shifts the rows below a new best ask, and empties a row the side no longer fills', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, book('ETH-USD', true, [100, 1], [102, 1, 103, 2]))
    updater.take(state)
    applyEvent(state, book('ETH-USD', false, [100, 0], [101, 4]))
    expect(updater.take(state)?.markets['ETH-USD']?.book).toEqual({
      bids: [{ row: 0, price: 0, size: 0 }],
      asks: [
        { row: 0, price: 101, size: 4 },
        { row: 1, price: 102, size: 1 },
        { row: 2, price: 103, size: 2 },
      ],
    })
  })

  it('sends no Book when only Levels beyond the top 16 changed', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    const bids: number[] = []
    for (let i = 0; i < 20; i += 1) bids.push(1000 - i, 1)
    applyEvent(state, book('BTC-USD', true, bids, [1001, 1]))
    updater.take(state)
    applyEvent(state, book('BTC-USD', false, [981, 9, 970, 3], []))
    expect(updater.take(state)).toBeNull()
  })
})

function book(
  market: 'BTC-USD' | 'ETH-USD',
  snapshot: boolean,
  bids: number[],
  asks: number[],
): MarketEvent {
  seq += 1
  return { kind: 'book', seq, receivedAt: seq, market, snapshot, bids, asks }
}

describe('the Frame update, when the Books go Stale (ADR 0007)', () => {
  it('sends each Market\u2019s Stale flag when it changes, and the Gaps since the last Frame', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'gap' })
    expect(updater.take(state)).toEqual({
      gaps: 1,
      markets: {
        'BTC-USD': { stale: true, trades: [] },
        'ETH-USD': { stale: true, trades: [] },
      },
    })
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'silence' })
    expect(updater.take(state)).toBeNull()
    applyEvent(state, book('ETH-USD', true, [10, 1], [11, 1]))
    const update = updater.take(state)
    expect(update?.gaps).toBeUndefined()
    expect(update?.markets['ETH-USD']?.stale).toBe(false)
    expect(update?.markets['BTC-USD']).toBeUndefined()
  })
})
