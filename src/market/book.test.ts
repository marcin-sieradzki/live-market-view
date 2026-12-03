import { describe, expect, it } from 'vitest'
import samples from '../../fixtures/coinbase-samples.ndjson?raw'
import { parseMessage } from '../feed/coinbase.ts'
import { FALLBACK_INCREMENTS } from '../feed/increments.ts'
import type { MarketEvent, MarketId } from '../feed/events.ts'
import { bestAsk, bestBid, topLevels } from './book.ts'
import { applyEvent, createMarketState, depthOf } from './market-state.ts'

/** The saved Coinbase messages, as the feed adapter turns them into events. */
const saved = samples
  .trim()
  .split('\n')
  .map((line) => {
    const [receivedAt, message] = line.split('\t') as [string, string]
    return parseMessage(message, Number(receivedAt), FALLBACK_INCREMENTS)
  })

let seq = 100
function book(
  market: MarketId,
  snapshot: boolean,
  bids: number[],
  asks: number[] = [],
): MarketEvent {
  seq += 1
  return { kind: 'book', seq, receivedAt: seq, market, snapshot, bids, asks }
}

describe('the Book', () => {
  it('is built from a level2 snapshot: best bid and best ask, each side best first', () => {
    const state = createMarketState()
    for (const event of saved[0]!) applyEvent(state, event)
    const btc = state.markets['BTC-USD'].book
    expect(bestBid(btc)).toEqual({ price: 5696243, size: 6255087 })
    expect(bestAsk(btc)).toEqual({ price: 5696244, size: 2000000 })
    expect(topLevels(btc.bids, 16)).toEqual([
      { price: 5696243, size: 6255087 },
      { price: 5696051, size: 17853 },
    ])
    expect(topLevels(btc.asks, 16)).toEqual([
      { price: 5696244, size: 2000000 },
      { price: 5696304, size: 17853 },
    ])
    expect(bestBid(state.markets['ETH-USD'].book)).toBeNull()
  })

  it('sorts a snapshot that arrives out of order', () => {
    const state = createMarketState()
    applyEvent(state, book('ETH-USD', true, [100, 1, 300, 3, 200, 2], [500, 5, 400, 4, 600, 6]))
    const eth = state.markets['ETH-USD'].book
    expect(topLevels(eth.bids, 3).map((l) => l.price)).toEqual([300, 200, 100])
    expect(topLevels(eth.asks, 3).map((l) => l.price)).toEqual([400, 500, 600])
  })

  it('takes updates: a new Level above the best bid becomes the best bid', () => {
    const state = createMarketState()
    for (const event of [...saved[0]!, ...saved[1]!]) applyEvent(state, event)
    // The saved update adds bids at 56965.41 and 56964.99, above the snapshot's 56962.43.
    expect(topLevels(state.markets['BTC-USD'].book.bids, 3)).toEqual([
      { price: 5696541, size: 17853 },
      { price: 5696499, size: 17853 },
      { price: 5696243, size: 6255087 },
    ])
  })

  it('changes the size of a Level that is already there, and adds new ones in price order', () => {
    const state = createMarketState()
    applyEvent(state, book('BTC-USD', true, [100, 1, 90, 1], [110, 1, 120, 1]))
    applyEvent(state, book('BTC-USD', false, [95, 7, 100, 4], [115, 2, 130, 3]))
    const btc = state.markets['BTC-USD'].book
    expect(topLevels(btc.bids, 16)).toEqual([
      { price: 100, size: 4 },
      { price: 95, size: 7 },
      { price: 90, size: 1 },
    ])
    expect(topLevels(btc.asks, 16)).toEqual([
      { price: 110, size: 1 },
      { price: 115, size: 2 },
      { price: 120, size: 1 },
      { price: 130, size: 3 },
    ])
  })

  it('removes a Level whose new size is 0, and ignores the removal of one it never had', () => {
    const state = createMarketState()
    applyEvent(state, book('BTC-USD', true, [100, 1, 90, 1], [110, 1, 120, 1]))
    applyEvent(state, book('BTC-USD', false, [100, 0, 80, 0], [110, 0]))
    const btc = state.markets['BTC-USD'].book
    expect(topLevels(btc.bids, 16)).toEqual([{ price: 90, size: 1 }])
    expect(bestAsk(btc)).toEqual({ price: 120, size: 1 })
  })

  it('is replaced whole by a new snapshot, as after a resubscribe', () => {
    const state = createMarketState()
    applyEvent(state, book('BTC-USD', true, [100, 1, 90, 1], [110, 1]))
    applyEvent(state, book('BTC-USD', true, [200, 2], [210, 2, 220, 0]))
    const btc = state.markets['BTC-USD'].book
    expect(topLevels(btc.bids, 16)).toEqual([{ price: 200, size: 2 }])
    expect(topLevels(btc.asks, 16)).toEqual([{ price: 210, size: 2 }])
  })

  it('keeps the sequence number of the last Book event, for the Gap check to come (ADR 0007)', () => {
    const state = createMarketState()
    for (const event of [...saved[0]!, ...saved[1]!]) applyEvent(state, event)
    expect(state.markets['BTC-USD'].book.seq).toBe(2)
  })

  it('stays sorted through many updates around the touch', () => {
    const state = createMarketState()
    const bids: number[] = []
    const asks: number[] = []
    for (let i = 0; i < 1000; i += 1) bids.push(10000 - i, 1)
    for (let i = 0; i < 1000; i += 1) asks.push(10001 + i, 1)
    applyEvent(state, book('ETH-USD', true, bids, asks))
    // Clear the top 10 bids, then fill every other one back in, smallest price first.
    const cleared: number[] = []
    for (let i = 0; i < 10; i += 1) cleared.push(10000 - i, 0)
    applyEvent(state, book('ETH-USD', false, cleared))
    applyEvent(state, book('ETH-USD', false, [9992, 5, 9994, 5, 9996, 5, 9998, 5, 10000, 5]))
    expect(topLevels(state.markets['ETH-USD'].book.bids, 7).map((l) => l.price)).toEqual([
      10000, 9998, 9996, 9994, 9992, 9990, 9989,
    ])
  })
})

describe('the depth of the Book', () => {
  it('adds up each side outward from the Spread, nearest Level first, as far as asked', () => {
    const state = createMarketState()
    applyEvent(
      state,
      book('BTC-USD', true, [98, 3, 100, 1, 99, 2, 97, 4], [101, 5, 103, 1, 102, 2]),
    )
    expect(depthOf(state, 'BTC-USD', 3)).toEqual({
      bids: [100, 1, 99, 3, 98, 6],
      asks: [101, 5, 102, 7, 103, 8],
    })
  })

  it('stops where a side runs out of Levels, and is empty for an empty Book', () => {
    const state = createMarketState()
    applyEvent(state, book('ETH-USD', true, [50, 2], []))
    expect(depthOf(state, 'ETH-USD', 60)).toEqual({ bids: [50, 2], asks: [] })
    expect(depthOf(state, 'BTC-USD', 60)).toEqual({ bids: [], asks: [] })
  })
})
