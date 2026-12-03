import { describe, expect, it } from 'vitest'
import {
  applyEvent,
  createMarketState,
  type MarketEvent,
  type MarketState,
} from './market-state.ts'
import {
  MAX_ORDERS,
  applyMarketEvent,
  cancelOrder,
  createPaperAccount,
  placeLimitOrder,
  placeMarketOrder,
  valueAccount,
  type PaperAccount,
} from './paper-account.ts'

// Seam 7 (docs/testing-seams.md): limit Orders rest until a Trade prints through their price.

/** Money is in millionths of a dollar. */
const usd = (dollars: number) => Math.round(dollars * 1_000_000)
/** BTC-USD ticks are 0.01 and size units 0.00000001 BTC. */
const BTC = 100_000_000

let seq = 0
function bookOf(bids: number[], asks: number[]): MarketState {
  const state = createMarketState()
  for (const market of ['BTC-USD', 'ETH-USD'] as const) {
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market,
      increments: { price: '0.01', size: '0.00000001' },
    })
    applyEvent(state, {
      kind: 'book',
      seq: ++seq,
      receivedAt: 0,
      market,
      snapshot: true,
      bids,
      asks,
    })
  }
  return state
}

/** Bid 99.99 and ask 100.00, one BTC at each, and more further out. */
const tight = () =>
  bookOf([9999, BTC, 9998, BTC, 9990, 10 * BTC], [10000, BTC, 10001, BTC, 10010, 10 * BTC])

let tradeId = 0
/** A real Trade printing at `price`, applied to market state and then to the Paper account. */
function print(account: PaperAccount, state: MarketState, price: number, market = 'BTC-USD') {
  const event: MarketEvent = {
    kind: 'trade',
    seq: ++seq,
    receivedAt: 0,
    market: market as 'BTC-USD',
    tradeId: ++tradeId,
    price,
    size: BTC / 100,
    side: 'buy',
    time: 1_000 + tradeId,
  }
  applyEvent(state, event)
  return applyMarketEvent(account, state, event)
}

const buyAt = (price: number, dollars: number) =>
  ({ market: 'BTC-USD', side: 'buy', price, size: { usd: usd(dollars) } }) as const

describe('limit Orders on the Paper account', () => {
  it('rests a buy below the Book, setting its margin aside, without changing equity', () => {
    const account = createPaperAccount()
    const state = tight()
    const result = placeLimitOrder(account, state, buyAt(9900, 99), 5_000)
    expect(result).toEqual({
      filled: false,
      resting: {
        id: 1,
        market: 'BTC-USD',
        side: 'buy',
        size: BTC,
        price: 9900,
        placedAt: 5_000,
        mid: 10000,
        takeProfit: null,
        stopLoss: null,
      },
    })
    const value = valueAccount(account, state)
    // $99 of margin and the $0.0198 maker fee are set aside for the Order.
    expect(value.balance).toBe(usd(10_000 - 99 - 0.0198))
    expect(value.equity).toBe(usd(10_000))
    expect(value.orders).toHaveLength(1)
    expect(value.positions).toEqual([])
  })

  it('does not fill on a Trade at its price, only on one that prints through it', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(account, state, buyAt(9900, 99), 0)
    expect(print(account, state, 9900)).toEqual([])
    expect(print(account, state, 9950)).toEqual([])
    expect(valueAccount(account, state).orders).toHaveLength(1)

    const fills = print(account, state, 9899)
    // Filled at its own price, not the Trade's, as maker: 0.02% of $99.
    expect(fills).toEqual([
      {
        filled: true,
        market: 'BTC-USD',
        side: 'buy',
        size: BTC,
        price: 9900,
        notional: usd(99),
        fee: usd(0.0198),
        levels: 0,
        reason: 'limit',
        order: 1,
      },
    ])
    const value = valueAccount(account, state)
    expect(value.orders).toEqual([])
    expect(value.positions[0]).toMatchObject({ side: 'long', size: BTC, entry: 9900 })
    expect(value.balance).toBe(usd(10_000 - 99 - 0.0198))
    // A second Trade through the price finds nothing left to fill.
    expect(print(account, state, 9800)).toEqual([])
  })

  it('fills a resting sell only on a Trade above its price', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(
      account,
      state,
      { market: 'BTC-USD', side: 'sell', price: 10100, size: { units: BTC } },
      0,
    )
    expect(print(account, state, 10100)).toEqual([])
    expect(print(account, state, 10101)).toMatchObject([{ side: 'sell', price: 10100 }])
    expect(valueAccount(account, state).positions[0]).toMatchObject({ side: 'short', size: BTC })
  })

  it('closes a long at its price with a resting sell, realising P&L', () => {
    const account = createPaperAccount()
    const state = tight()
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { units: BTC } })
    placeLimitOrder(
      account,
      state,
      { market: 'BTC-USD', side: 'sell', price: 10500, size: { units: BTC } },
      0,
    )
    print(account, state, 10501)
    const value = valueAccount(account, state)
    expect(value.positions).toEqual([])
    // +$5, less $0.05 taker to open and $0.021 maker to close.
    expect(value.balance).toBe(usd(10_000 + 5 - 0.05 - 0.021))
  })

  it('fills a limit that already crosses the Book at once, as a taker, up to its price', () => {
    const account = createPaperAccount()
    const state = tight()
    // 3 BTC at up to 100.01: 2 BTC are there (100.00 and 100.01); the third rests at 100.01.
    const result = placeLimitOrder(
      account,
      state,
      { market: 'BTC-USD', side: 'buy', price: 10001, size: { units: 3 * BTC } },
      0,
    )
    expect(result).toMatchObject({
      filled: true,
      size: 2 * BTC,
      notional: usd(200.01),
      // 0.05% taker on $200.01.
      fee: usd(0.100005),
      levels: 2,
      resting: { size: BTC, price: 10001 },
    })
    const value = valueAccount(account, state)
    expect(value.positions[0]).toMatchObject({ side: 'long', size: 2 * BTC })
    expect(value.orders).toMatchObject([{ size: BTC, price: 10001 }])
  })

  it('fills a crossing sell completely when the bids hold its size', () => {
    const account = createPaperAccount()
    const result = placeLimitOrder(
      account,
      tight(),
      { market: 'BTC-USD', side: 'sell', price: 9999, size: { usd: usd(99.99) } },
      0,
    )
    expect(result).toMatchObject({ filled: true, size: BTC, price: 9999 })
    expect(result).not.toHaveProperty('resting')
    expect(valueAccount(account, tight()).orders).toEqual([])
  })

  it('cancels a resting Order, returning what it set aside', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(account, state, buyAt(9900, 99), 0)
    expect(cancelOrder(account, state, 1)).toMatchObject({
      filled: false,
      cancelled: { id: 1, price: 9900 },
    })
    expect(valueAccount(account, state)).toMatchObject({ balance: usd(10_000), orders: [] })
    expect(print(account, state, 9000)).toEqual([])
    expect(cancelOrder(account, state, 1)).toEqual({
      filled: false,
      reason: 'That Order is no longer open.',
    })
  })

  it('pauses trade-through fills while the Book is Stale, and resumes once it is rebuilt', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(account, state, buyAt(9900, 99), 0)
    applyEvent(state, { kind: 'stale', receivedAt: 1, reason: 'gap' })
    expect(print(account, state, 9800)).toEqual([])
    applyEvent(state, {
      kind: 'book',
      seq: ++seq,
      receivedAt: 2,
      market: 'BTC-USD',
      snapshot: true,
      bids: [9799, BTC],
      asks: [9800, BTC],
    })
    expect(print(account, state, 9800)).toHaveLength(1)
  })

  it('fills only on Trades in its own Market', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(account, state, buyAt(9900, 99), 0)
    expect(print(account, state, 9000, 'ETH-USD')).toEqual([])
    expect(valueAccount(account, state).orders).toHaveLength(1)
  })

  it('refuses a limit under $10, one it cannot afford, a bad price and too many Orders', () => {
    const account = createPaperAccount()
    const state = tight()
    expect(placeLimitOrder(account, state, buyAt(9900, 9.99), 0)).toEqual({
      filled: false,
      reason: 'An Order must be at least $10.',
    })
    expect(placeLimitOrder(account, state, buyAt(9900, 10_000), 0)).toEqual({
      filled: false,
      reason: 'This Order needs more than the available balance.',
    })
    expect(placeLimitOrder(account, state, buyAt(0, 50), 0)).toEqual({
      filled: false,
      reason: 'A limit price must be above zero.',
    })
    for (let i = 0; i < MAX_ORDERS; i += 1) placeLimitOrder(account, state, buyAt(9000 + i, 10), 0)
    expect(placeLimitOrder(account, state, buyAt(9500, 10), 0)).toEqual({
      filled: false,
      reason: `At most ${MAX_ORDERS} Orders can rest at once.`,
    })
  })

  it('refuses a limit while the Book is Stale, since it cannot tell whether it crosses', () => {
    const account = createPaperAccount()
    const state = tight()
    applyEvent(state, { kind: 'stale', receivedAt: 1, reason: 'gap' })
    expect(placeLimitOrder(account, state, buyAt(9900, 99), 0)).toEqual({
      filled: false,
      reason: 'The Book is Stale: Orders wait until it is rebuilt.',
    })
  })

  it('keeps money exact over many placed, filled and cancelled limits', () => {
    const account = createPaperAccount()
    const state = tight()
    for (let i = 0; i < 300; i += 1) {
      placeLimitOrder(account, state, buyAt(9900, 33.33), 0)
      placeLimitOrder(account, state, buyAt(9800, 10), 0)
      print(account, state, 9899)
      cancelOrder(account, state, valueAccount(account, state).orders[0]!.id)
      placeLimitOrder(
        account,
        state,
        { market: 'BTC-USD', side: 'sell', price: 9950, size: { units: 33_666_666 } },
        0,
      )
      print(account, state, 9951)
    }
    const value = valueAccount(account, state)
    expect(value.orders).toEqual([])
    expect(value.positions).toEqual([])
    expect(Number.isSafeInteger(value.balance)).toBe(true)
    expect(value.balance).toBe(value.equity)
  })
})

describe('limit Orders with leverage', () => {
  it('sets aside margin at the Order’s leverage, and opens the Position at it', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(account, state, { ...buyAt(9900, 99), leverage: 5 }, 0)
    // $99 ÷ 5 of margin and the $0.0198 maker fee.
    expect(valueAccount(account, state).balance).toBe(usd(10_000 - 19.8 - 0.0198))
    print(account, state, 9899)
    expect(valueAccount(account, state).positions[0]).toMatchObject({
      leverage: 5,
      margin: usd(19.8),
    })
    expect(valueAccount(account, state).balance).toBe(usd(10_000 - 19.8 - 0.0198))
  })
})

describe('limit Orders with a Take-profit and Stop-loss', () => {
  it('carries them while resting and sets them on the Position it opens', () => {
    const account = createPaperAccount()
    const state = tight()
    const order = { ...buyAt(9900, 99), takeProfit: 10500, stopLoss: 9500 }
    expect(placeLimitOrder(account, state, order, 0)).toMatchObject({
      resting: { takeProfit: 10500, stopLoss: 9500 },
    })
    print(account, state, 9899)
    expect(valueAccount(account, state).positions[0]).toMatchObject({
      takeProfit: 10500,
      stopLoss: 9500,
    })
    // The next Trade at the Stop-loss closes it.
    expect(print(account, state, 9500)).toMatchObject([{ reason: 'stop-loss' }])
    expect(valueAccount(account, state).positions).toEqual([])
  })

  it('refuses exits on the wrong side of the Mid price', () => {
    const account = createPaperAccount()
    expect(placeLimitOrder(account, tight(), { ...buyAt(9900, 99), stopLoss: 10100 }, 0)).toEqual({
      filled: false,
      reason: "A long's Stop-loss must be below the Mid price.",
    })
  })
})

describe('a limit Order is placed whole or not at all', () => {
  it('refuses, changing nothing, when the crossing part leaves too little to set aside for the rest', () => {
    const account = createPaperAccount()
    const state = bookOf([10000, BTC], [10001, BTC])
    // Enough for 2 BTC at 50.00 and the fees on that, but the crossing BTC sells at 100.00 and
    // its margin and fee take all of it: nothing would be left for the resting BTC.
    account.balance = usd(100.05)
    const before = structuredClone(account)
    const sell = { market: 'BTC-USD', side: 'sell', price: 5000, size: { units: 2 * BTC } } as const
    expect(placeLimitOrder(account, state, sell, 0)).toEqual({
      filled: false,
      reason: 'This Order needs more than the available balance.',
    })
    expect(account).toEqual(before)
  })

  it('sets aside the full margin and maker fee for the part that rests after crossing', () => {
    const account = createPaperAccount()
    const state = bookOf([10000, BTC], [10001, BTC])
    const sell = { market: 'BTC-USD', side: 'sell', price: 5000, size: { units: 2 * BTC } } as const
    const result = placeLimitOrder(account, state, sell, 0)
    expect(result).toMatchObject({ filled: true, size: BTC, resting: { size: BTC } })
    expect(account.orders[0]!.reserved).toBe(usd(50 + 0.01))
  })

  it('refuses a Stop-loss beyond the liquidation price the Order would leave', () => {
    const account = createPaperAccount()
    const order = { ...buyAt(9900, 99), leverage: 10, stopLoss: 8000 }
    expect(placeLimitOrder(account, tight(), order, 0)).toEqual({
      filled: false,
      reason: "A long's Stop-loss must be above its liquidation price.",
    })
    expect(account.orders).toEqual([])
  })
})
