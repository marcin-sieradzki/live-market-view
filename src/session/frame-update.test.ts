import { describe, expect, it } from 'vitest'
import {
  applyEvent,
  createMarketState,
  marketOf,
  removeMarket,
  type MarketEvent,
} from '../market/market-state.ts'
import { createFrameUpdater, type Wanted } from './frame-update.ts'
import {
  closePosition,
  cancelOrder,
  createPaperAccount,
  placeLimitOrder,
  placeMarketOrder,
  setExits,
  valueAccount,
} from '../market/paper-account.ts'

let seq = 0
function trade(market: 'BTC-USD' | 'ETH-USD', price: number, time: number): MarketEvent {
  seq += 1
  return {
    kind: 'trade',
    seq,
    receivedAt: time,
    market,
    tradeId: seq,
    price,
    size: 500,
    side: 'sell',
    time,
  }
}

const TRADES: Wanted = { market: 'BTC-USD', panel: 'trades' }
const DEPTH: Wanted = { market: 'BTC-USD', panel: 'depth' }

describe('the Frame update', () => {
  it('while the Trades tab is open, sends each Market’s new Trades with their direction', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('BTC-USD', 100, 1))
    applyEvent(state, trade('BTC-USD', 99, 2))
    applyEvent(state, trade('ETH-USD', 50, 3))
    const update = updater.take(state, undefined, TRADES)
    expect(update?.markets['BTC-USD']?.trades).toEqual([
      { price: 100, size: 500, side: 'sell', time: 1, direction: 'up' },
      { price: 99, size: 500, side: 'sell', time: 2, direction: 'up' },
    ])
    expect(update?.markets['ETH-USD']?.trades).toHaveLength(1)
  })

  it('sends no Trades while the Trades tab is closed, then the newest 40 when it opens', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    for (let i = 0; i < 100; i += 1) applyEvent(state, trade('ETH-USD', 1000 + i, i))
    expect(updater.take(state)?.markets['ETH-USD']?.trades).toBeUndefined()
    applyEvent(state, trade('ETH-USD', 2000, 100))
    const trades = updater.take(state, undefined, TRADES)?.markets['ETH-USD']?.trades ?? []
    expect(trades.map((t) => t.price)).toEqual([
      ...Array.from({ length: 39 }, (_, i) => 1061 + i),
      2000,
    ])
  })

  it('sends the last price and nothing for the other Market', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('BTC-USD', 100, 1))
    applyEvent(state, trade('BTC-USD', 101, 2))
    const update = updater.take(state)
    expect(Object.keys(update?.markets ?? {})).toEqual(['BTC-USD'])
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(101)
  })

  it('is empty when nothing changed since the last Frame', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('ETH-USD', 100, 1))
    updater.take(state, undefined, TRADES)
    expect(updater.take(state, undefined, TRADES)).toBeNull()
  })

  it('sends only the Trades since the last Frame, never the ones already sent', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('ETH-USD', 100, 1))
    updater.take(state, undefined, TRADES)
    applyEvent(state, trade('ETH-USD', 99, 2))
    expect(updater.take(state, undefined, TRADES)?.markets['ETH-USD']?.trades).toEqual([
      { price: 99, size: 500, side: 'sell', time: 2, direction: 'up' },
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
    // ETH-USD streams: market state holds it, with the increments it was sent.
    marketOf(state, 'ETH-USD')
    applyEvent(state, { kind: 'connection', receivedAt: 0, state: 'live' })
    expect(updater.take(state)).toEqual({
      connection: 'live',
      markets: { 'ETH-USD': { increments: { price: '0.01', size: '0.00000001' } } },
    })
    expect(updater.take(state)).toBeNull()
  })

  it('after a long pause (a hidden tab) sends one update with only the newest 40 Trades', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    for (let i = 0; i < 5000; i += 1) applyEvent(state, trade('BTC-USD', 1000 + i, i))
    const trades = updater.take(state, undefined, TRADES)?.markets['BTC-USD']?.trades ?? []
    expect(trades).toHaveLength(40)
    expect(trades.at(-1)).toMatchObject({ price: 5999, time: 4999 })
    expect(updater.take(state, undefined, TRADES)).toBeNull()
  })

  it('sends each Market’s Session stats whenever a Trade changes them, whichever tab is open', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('ETH-USD', 100, 1))
    applyEvent(state, trade('ETH-USD', 90, 2))
    expect(updater.take(state)?.markets['ETH-USD']?.stats).toEqual({
      open: 100,
      high: 100,
      low: 90,
      volume: 1000,
    })
    applyEvent(state, trade('ETH-USD', 95, 3))
    expect(updater.take(state)?.markets['ETH-USD']?.stats).toEqual({
      open: 100,
      high: 100,
      low: 90,
      volume: 1500,
    })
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

describe('the Frame update’s depth', () => {
  it('while the Depth tab is open, sends the chosen Market’s nearest 60 Levels a side with running totals', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    const bids: number[] = []
    for (let i = 0; i < 70; i += 1) bids.push(1000 - i, 2)
    applyEvent(state, book('BTC-USD', true, bids, [1001, 3, 1002, 1]))
    applyEvent(state, book('ETH-USD', true, [10, 1], [11, 1]))
    const update = updater.take(state, undefined, DEPTH)
    const depth = update?.markets['BTC-USD']?.depth
    expect(depth?.asks).toEqual([1001, 3, 1002, 4])
    expect(depth?.bids).toHaveLength(120)
    expect(depth?.bids.slice(-2)).toEqual([941, 120])
    expect(update?.markets['ETH-USD']?.depth).toBeUndefined()
  })

  it('sends the depth again only when it changed, and not at all with another tab open', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, book('BTC-USD', true, [100, 1], [101, 1]))
    expect(updater.take(state)?.markets['BTC-USD']?.depth).toBeUndefined()
    expect(updater.take(state, undefined, DEPTH)?.markets['BTC-USD']?.depth).toEqual({
      bids: [100, 1],
      asks: [101, 1],
    })
    expect(updater.take(state, undefined, DEPTH)).toBeNull()
    applyEvent(state, book('BTC-USD', false, [99, 4], []))
    expect(updater.take(state, undefined, DEPTH)?.markets['BTC-USD']?.depth).toEqual({
      bids: [100, 1, 99, 5],
      asks: [101, 1],
    })
  })

  it('sends the other Market’s whole depth at once when the Market is switched', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, book('ETH-USD', true, [10, 1], [11, 2]))
    updater.take(state, undefined, DEPTH)
    expect(
      updater.take(state, undefined, { market: 'ETH-USD', panel: 'depth' })?.markets['ETH-USD']
        ?.depth,
    ).toEqual({ bids: [10, 1], asks: [11, 2] })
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
    applyEvent(state, book('BTC-USD', true, [10, 1], [11, 1]))
    applyEvent(state, book('ETH-USD', true, [10, 1], [11, 1]))
    updater.take(state)
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'gap' })
    expect(updater.take(state)).toEqual({
      gaps: 1,
      markets: {
        'BTC-USD': { stale: true },
        'ETH-USD': { stale: true },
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

describe('the Frame update, with the Paper account (ADR 0017)', () => {
  const BOOK_TAB: Wanted = { market: 'BTC-USD', panel: 'book' }

  it('carries the account only when it changed since the last Frame', () => {
    const state = createMarketState()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    applyEvent(state, book('BTC-USD', true, [9999, 100_000_000], [10000, 100_000_000]))
    const account = createPaperAccount()
    const updater = createFrameUpdater()
    const first = updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))
    expect(first?.account).toMatchObject({
      balance: 10_000_000_000,
      equity: 10_000_000_000,
      unrealised: 0,
      positions: [],
      history: [],
      orders: [],
    })
    expect(updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))).toBeNull()

    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: 50_000_000 } })
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account?.positions,
    ).toHaveLength(1)

    // The bid moves: the Mid price and the unrealised P&L with it.
    applyEvent(state, book('BTC-USD', false, [9999, 0, 9990, 100_000_000], []))
    const moved = updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))
    expect(moved?.account?.unrealised).toBe(-25_000)
    applyEvent(state, book('ETH-USD', true, [10, 1], [11, 1]))
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account,
    ).toBeUndefined()
  })

  it('carries the account when a limit Order rests or is cancelled', () => {
    const state = createMarketState()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    applyEvent(state, book('BTC-USD', true, [9999, 100_000_000], [10000, 100_000_000]))
    const account = createPaperAccount()
    const updater = createFrameUpdater()
    updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))
    const order = {
      market: 'BTC-USD',
      side: 'buy',
      price: 9900,
      size: { usd: 99_000_000 },
    } as const
    placeLimitOrder(account, state, order, 0)
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account?.orders,
    ).toMatchObject([{ id: 1, price: 9900 }])
    expect(updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))).toBeNull()
    cancelOrder(account, state, 1)
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account?.orders,
    ).toEqual([])
  })

  it('carries the account when a Take-profit or Stop-loss is set or cleared', () => {
    const state = createMarketState()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    applyEvent(state, book('BTC-USD', true, [9999, 100_000_000], [10000, 100_000_000]))
    const account = createPaperAccount()
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: 50_000_000 } })
    const updater = createFrameUpdater()
    updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))
    setExits(account, state, { market: 'BTC-USD', takeProfit: 11000, stopLoss: null })
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account?.positions[0],
    ).toMatchObject({ takeProfit: 11000 })
    setExits(account, state, { market: 'BTC-USD', takeProfit: 11000, stopLoss: 9000 })
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account?.positions[0],
    ).toMatchObject({ stopLoss: 9000 })
  })

  it('carries the History only when a trade closed, and the Stats whenever they moved', () => {
    const state = createMarketState()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    applyEvent(state, book('BTC-USD', true, [9999, 100_000_000], [10000, 100_000_000]))
    const account = createPaperAccount()
    const updater = createFrameUpdater()
    expect(
      updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account?.history,
    ).toEqual([])
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: 50_000_000 } })
    const opened = updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account
    expect(opened?.history).toBeUndefined()
    expect(opened?.stats.maxDrawdown).toBeGreaterThan(0)

    closePosition(account, state, 'BTC-USD', 7)
    const closed = updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))?.account
    expect(closed?.history).toMatchObject([{ reason: 'manual', at: 7 }])
    expect(closed?.stats.trades).toBe(1)
    expect(updater.take(state, undefined, BOOK_TAB, valueAccount(account, state))).toBeNull()
  })
})

describe('the Frame update, as Markets come and go (spec #33)', () => {
  it('sends only the Markets the state holds', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, trade('ETH-USD', 100, 1))
    expect(Object.keys(updater.take(state)?.markets ?? {})).toEqual(['ETH-USD'])
  })

  it('sends a Market that was removed and joined again from scratch, marked fresh', () => {
    const state = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(state, book('BTC-USD', true, [10, 1], [11, 1]))
    applyEvent(state, trade('BTC-USD', 100, 1))
    expect(updater.take(state)?.markets['BTC-USD']?.fresh).toBeUndefined()
    removeMarket(state, 'BTC-USD')
    expect(updater.take(state)).toBeNull()
    applyEvent(state, book('BTC-USD', true, [10, 1], [11, 1]))
    const change = updater.take(state)?.markets['BTC-USD']
    expect(change?.fresh).toBe(true)
    // The same Book as before is sent again whole, since the view dropped it.
    expect(change?.book?.bids).toEqual([{ row: 0, price: 10, size: 1 }])
    expect(change?.lastPrice).toBeUndefined()
  })
})

describe('the Frame update’s ticker figures (seam 4, ADR 0018)', () => {
  const ticker = (market: 'BTC-USD' | 'SOL-USD', price: number): MarketEvent => ({
    kind: 'ticker',
    seq: 0,
    receivedAt: 0,
    market,
    price,
    change: 12,
    volume: 5,
    bid: price - 1,
    ask: price + 1,
  })

  it('arrive at most 4 times a second, each time the Markets whose figures changed', () => {
    const live = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(live, ticker('BTC-USD', 100))
    applyEvent(live, ticker('SOL-USD', 200))
    expect(Object.keys(updater.live(live, 1000).tickers ?? {})).toEqual(['BTC-USD', 'SOL-USD'])
    applyEvent(live, ticker('SOL-USD', 201))
    // Frames 16 ms apart: nothing until 250 ms have passed.
    for (let t = 1016; t < 1250; t += 16) expect(updater.live(live, t).tickers).toBeUndefined()
    expect(updater.live(live, 1250).tickers).toEqual({
      'SOL-USD': { price: 201, change: 12, volume: 5, bid: 200, ask: 202, increments: null },
    })
    expect(updater.live(live, 1600).tickers).toBeUndefined()
  })

  it('carry the streamed Markets whenever they change', () => {
    const live = createMarketState()
    const updater = createFrameUpdater()
    applyEvent(live, { kind: 'streams', receivedAt: 0, markets: ['BTC-USD'] })
    expect(updater.live(live, 0).streamed).toEqual(['BTC-USD'])
    expect(updater.live(live, 10).streamed).toBeUndefined()
    applyEvent(live, { kind: 'streams', receivedAt: 0, markets: ['BTC-USD', 'SOL-USD'] })
    expect(updater.live(live, 20).streamed).toEqual(['BTC-USD', 'SOL-USD'])
  })
})
