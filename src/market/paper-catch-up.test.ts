import { describe, expect, it } from 'vitest'
import type { Candle, Increments } from '../feed/events.ts'
import { applyEvent, createMarketState, type MarketState } from './market-state.ts'
import {
  createPaperAccount,
  placeLimitOrder,
  placeMarketOrder,
  valueAccount,
  type PaperAccount,
} from './paper-account.ts'
import { catchUp } from './paper-catch-up.ts'

// Seam 7 (docs/testing-seams.md): the time the tab was closed, caught up from 1-minute Candles.

/** Money is in millionths of a dollar. */
const usd = (dollars: number) => Math.round(dollars * 1_000_000)
/** BTC-USD ticks are 0.01 and size units 0.00000001 BTC. */
const BTC = 100_000_000
const INCREMENTS: Increments = { price: '0.01', size: '0.00000001' }
const MINUTE = 60_000
/** When the account was last saved: the tab closed after this. */
const SAVED = 1_000 * MINUTE

/** Bid 99.99 and ask 100.00, ten BTC each side. */
function book(): MarketState {
  const state = createMarketState()
  applyEvent(state, {
    kind: 'increments',
    receivedAt: 0,
    market: 'BTC-USD',
    increments: INCREMENTS,
  })
  applyEvent(state, {
    kind: 'book',
    seq: 1,
    receivedAt: 0,
    market: 'BTC-USD',
    snapshot: true,
    bids: [9999, 10 * BTC],
    asks: [10000, 10 * BTC],
  })
  return state
}

/** A long of one BTC at 100.00 with the given leverage and exits. */
function long(exits: { takeProfit?: number; stopLoss?: number } = {}, leverage = 1) {
  const account = createPaperAccount()
  const order = {
    market: 'BTC-USD',
    side: 'buy',
    size: { units: BTC },
    leverage,
    ...exits,
  } as const
  expect(placeMarketOrder(account, book(), order).filled).toBe(true)
  return account
}

/** The n-th minute after the save, as `open high low close` in ticks. */
function candle(n: number, open: number, high: number, low: number, close: number): Candle {
  return { start: SAVED + n * MINUTE, open, high, low, close, volume: BTC }
}

const caughtUp = (account: PaperAccount, candles: Candle[]) =>
  catchUp(account, { 'BTC-USD': { increments: INCREMENTS, candles } }, SAVED)

describe('catching up the time the tab was closed (ADR 0017)', () => {
  it('closes a long at its Stop-loss price when a Candle trades down through it', () => {
    const account = long({ stopLoss: 9500 })
    const events = caughtUp(account, [
      candle(1, 10000, 10050, 9800, 9900),
      candle(2, 9900, 9950, 9400, 9600),
    ])
    expect(events).toEqual([
      {
        at: SAVED + 2 * MINUTE,
        reason: 'stop-loss',
        market: 'BTC-USD',
        side: 'long',
        size: BTC,
        price: 9500,
        fee: usd(0.0475),
        pnl: usd(-5 - 0.05 - 0.0475),
        returned: usd(95 - 0.0475),
      },
    ])
    expect(account.positions).toEqual({})
    expect(account.balance).toBe(usd(10_000 - 0.05 - 5 - 0.0475))
  })

  it('writes what it closed in the History at the Candle’s time', () => {
    const account = long({ stopLoss: 9500 })
    caughtUp(account, [candle(1, 10000, 10050, 9400, 9600)])
    expect(account.history).toEqual([
      {
        reason: 'stop-loss',
        market: 'BTC-USD',
        side: 'long',
        size: BTC,
        entry: 10000,
        exit: 9500,
        fees: usd(0.05 + 0.0475),
        pnl: usd(-5 - 0.05 - 0.0475),
        at: SAVED + MINUTE,
      },
    ])
    expect(account.stats).toMatchObject({ trades: 1, wins: 0, worst: usd(-5 - 0.05 - 0.0475) })
  })

  it('closes a long at its Take-profit price when a Candle trades up through it', () => {
    const account = long({ takeProfit: 10500, stopLoss: 9500 })
    const events = caughtUp(account, [candle(1, 10000, 10600, 9900, 10550)])
    expect(events).toMatchObject([
      { reason: 'take-profit', price: 10500, pnl: usd(5 - 0.05 - 0.0525) },
    ])
    expect(account.positions).toEqual({})
  })

  it('counts the Stop-loss when one Candle crossed both, whichever way the Candle went', () => {
    for (const [open, close] of [
      [10000, 9600],
      [9600, 10000],
    ] as const) {
      const account = long({ takeProfit: 10500, stopLoss: 9500 })
      const events = caughtUp(account, [candle(1, open, 10600, 9400, close)])
      expect(events).toMatchObject([{ reason: 'stop-loss', price: 9500 }])
    }
  })

  it('closes a short at its Stop-loss price when a Candle trades up through it', () => {
    const account = createPaperAccount()
    const sell = { market: 'BTC-USD', side: 'sell', size: { units: BTC }, stopLoss: 10500 } as const
    placeMarketOrder(account, book(), sell)
    const events = caughtUp(account, [candle(1, 9999, 10600, 9990, 10200)])
    expect(events).toMatchObject([{ reason: 'stop-loss', side: 'short', price: 10500 }])
  })

  it('liquidates at the liquidation price when a Candle trades through it', () => {
    const account = long({}, 10)
    const liquidation = valueAccount(account, book()).positions[0]!.liquidation!
    expect(liquidation).toBe(9045)
    const events = caughtUp(account, [candle(1, 10000, 10000, 8000, 8500)])
    expect(events).toMatchObject([
      { reason: 'liquidation', side: 'long', price: 9045, pnl: usd(-9.55 - 0.05 - 0.045225) },
    ])
    expect(account.positions).toEqual({})
    // What was left of the margin, less the fee, came back; nothing past it was taken.
    expect(account.balance).toBe(usd(10_000 - 10 - 0.05 + 10 - 9.55 - 0.045225))
  })

  it('liquidates before a Stop-loss that lies beyond the liquidation price', () => {
    // Set before such a Stop-loss was refused, as an older save may hold one.
    const account = long({}, 10)
    account.positions['BTC-USD']!.stopLoss = 8800
    const events = caughtUp(account, [candle(1, 10000, 10000, 8000, 8500)])
    expect(events).toMatchObject([{ reason: 'liquidation', price: 9045 }])
  })

  it('fills a resting limit buy whole at its price, as maker, when a Candle trades below it', () => {
    const account = createPaperAccount()
    const limit = { market: 'BTC-USD', side: 'buy', price: 9900, size: { units: BTC } } as const
    placeLimitOrder(account, book(), limit, 0)
    const events = caughtUp(account, [candle(1, 10000, 10000, 9850, 9950)])
    expect(events).toMatchObject([
      { reason: 'limit', order: 1, side: 'buy', size: BTC, price: 9900, fee: usd(0.0198) },
    ])
    expect(account.orders).toEqual([])
    expect(account.positions['BTC-USD']).toMatchObject({ side: 'long', size: BTC, cost: usd(99) })
  })

  it('leaves a limit Order resting when a Candle only touches its price', () => {
    const account = createPaperAccount()
    const limit = { market: 'BTC-USD', side: 'sell', price: 10100, size: { units: BTC } } as const
    placeLimitOrder(account, book(), limit, 0)
    expect(caughtUp(account, [candle(1, 10000, 10100, 9950, 10050)])).toEqual([])
    expect(account.orders).toHaveLength(1)
  })

  it('fills a limit and then the Stop-loss it set, in the order the price reached them', () => {
    const account = createPaperAccount()
    const limit = {
      market: 'BTC-USD',
      side: 'buy',
      price: 9900,
      size: { units: BTC },
      stopLoss: 9500,
    } as const
    placeLimitOrder(account, book(), limit, 0)
    const events = caughtUp(account, [candle(1, 10000, 10000, 9400, 9450)])
    expect(events).toMatchObject([
      { reason: 'limit', price: 9900 },
      { reason: 'stop-loss', price: 9500 },
    ])
    expect(account.positions).toEqual({})
  })

  it('changes nothing when no Candle crossed a price', () => {
    const account = long({ takeProfit: 10500, stopLoss: 9500 })
    placeLimitOrder(
      account,
      book(),
      { market: 'BTC-USD', side: 'buy', price: 9000, size: { units: BTC } },
      0,
    )
    const before = structuredClone(account)
    const events = caughtUp(account, [
      candle(1, 10000, 10400, 9600, 10100),
      candle(2, 10100, 10450, 9550, 9700),
    ])
    expect(events).toEqual([])
    expect(account).toEqual(before)
  })

  it('ignores Candles that started before the save', () => {
    const account = long({ stopLoss: 9500 })
    expect(caughtUp(account, [candle(-1, 10000, 10000, 9000, 9900)])).toEqual([])
    expect(account.positions['BTC-USD']).toBeDefined()
  })

  it('fills at the trigger price when the price gapped past it between Candles', () => {
    const account = long({ stopLoss: 9500 })
    const events = caughtUp(account, [
      candle(1, 10000, 10000, 9700, 9700),
      candle(2, 9300, 9300, 9300, 9300),
    ])
    expect(events).toMatchObject([{ reason: 'stop-loss', price: 9500, at: SAVED + 2 * MINUTE }])
  })

  it('uses the Candle the save fell in, as the price may have reached a trigger after the save', () => {
    const account = long({ stopLoss: 9500 })
    const since = SAVED + 30_000
    const events = catchUp(
      account,
      { 'BTC-USD': { increments: INCREMENTS, candles: [candle(0, 10000, 10000, 9400, 9600)] } },
      since,
    )
    expect(events).toMatchObject([{ reason: 'stop-loss', price: 9500, at: SAVED }])
  })

  it('fills no Order from a Candle that started before it was placed', () => {
    const account = createPaperAccount()
    const limit = { market: 'BTC-USD', side: 'buy', price: 9900, size: { units: BTC } } as const
    // Placed in the minute of the save: that minute's low may have come before it.
    placeLimitOrder(account, book(), limit, SAVED + 20_000)
    const history = (candles: Candle[]) => ({ 'BTC-USD': { increments: INCREMENTS, candles } })
    expect(
      catchUp(account, history([candle(0, 10000, 10000, 9800, 9950)]), SAVED + 30_000),
    ).toEqual([])
    expect(
      catchUp(account, history([candle(1, 10000, 10000, 9800, 9950)]), SAVED + 30_000),
    ).toMatchObject([{ reason: 'limit', price: 9900 }])
  })

  it('closes no Position from a Candle that started before it opened', () => {
    const account = createPaperAccount()
    const order = { market: 'BTC-USD', side: 'buy', size: { units: BTC }, stopLoss: 9500 } as const
    // Opened live after an earlier catch-up stopped short; the next one goes over that time again.
    placeMarketOrder(account, book(), order, SAVED + 5 * MINUTE)
    expect(caughtUp(account, [candle(1, 10000, 10000, 9400, 9600)])).toEqual([])
    expect(caughtUp(account, [candle(6, 10000, 10000, 9400, 9600)])).toMatchObject([
      { reason: 'stop-loss', price: 9500 },
    ])
  })
})
