import { describe, expect, it } from 'vitest'
import { applyEvent, createMarketState, type MarketState } from './market-state.ts'
import {
  applyMarketEvent,
  createPaperAccount,
  estimateTicket,
  placeLimitOrder,
  placeMarketOrder,
  valueAccount,
  type MarketOrder,
  type Ticket,
} from './paper-account.ts'

/** Money is in millionths of a dollar. */
const usd = (dollars: number) => Math.round(dollars * 1_000_000)
/** BTC-USD ticks are 0.01 and size units 0.00000001 BTC. */
const BTC = 100_000_000

let seq = 0
function bookOf(bids: number[], asks: number[]): MarketState {
  const state = createMarketState()
  applyEvent(state, {
    kind: 'increments',
    receivedAt: 0,
    market: 'BTC-USD',
    increments: { price: '0.01', size: '0.00000001' },
  })
  applyEvent(state, {
    kind: 'book',
    seq: ++seq,
    receivedAt: 0,
    market: 'BTC-USD',
    snapshot: true,
    bids,
    asks,
  })
  return state
}

/** Bid 99.99 and ask 100.00, one BTC at each, and more further out. */
const tight = () =>
  bookOf([9999, BTC, 9998, BTC, 9990, 10 * BTC], [10000, BTC, 10001, BTC, 10010, 10 * BTC])

/** A thousand BTC on each side, for sizes the balance limits before the Book does. */
const deep = () => bookOf([9999, 1000 * BTC], [10000, 1000 * BTC])

/** The real-sized outlier Book from the Recording tests: prices near 100k, sizes past 2^32. */
const outlier = () =>
  bookOf(
    [9_412_345_67, 12_345_678, 9_412_300_00, 5_000_000_000, 9_400_000_00, 900_000_000_000],
    [9_412_345_68, 7_654_321, 9_412_400_00, 6_000_000_000, 9_500_000_00, 900_000_000_000],
  )

const order = (o: Partial<MarketOrder> & Pick<MarketOrder, 'size'>): MarketOrder => ({
  market: 'BTC-USD',
  side: 'buy',
  leverage: 1,
  ...o,
})

/** The ticket before a size is typed. */
const blank = (leverage = 1): Ticket => ({ market: 'BTC-USD', side: 'buy', leverage, size: null })

describe('the ticket estimate (seam 7)', () => {
  it.each([
    ['a small buy in USD', tight, order({ size: { usd: usd(50) } })],
    ['a buy that walks three Levels', tight, order({ size: { usd: usd(250) } })],
    ['a sell in BTC', tight, order({ side: 'sell', size: { units: (3 * BTC) / 2 } })],
    ['a leveraged buy', deep, order({ size: { usd: usd(20_000) }, leverage: 5 })],
    ['a big buy on the outlier Book', outlier, order({ size: { usd: usd(9_000) } })],
    [
      'a 10x sell on the outlier Book',
      outlier,
      order({ side: 'sell', size: { usd: usd(90_000) }, leverage: 10 }),
    ],
  ])('equals the Fill a market Order gets on the same Book: %s', (_, book, typed) => {
    const account = createPaperAccount()
    const state = book()
    const estimate = estimateTicket(account, state, typed).order
    const before = structuredClone(account)
    expect(account).toEqual(before)
    const fill = placeMarketOrder(account, state, typed)
    if (!fill.filled || !estimate || !estimate.filled) throw new Error('expected both to fill')
    const { slippage, best, margin, liquidation, ...same } = estimate
    expect(same).toEqual(fill)
    const position = valueAccount(account, state).positions[0]!
    expect(margin).toBe(position.margin)
    expect(liquidation).toBe(position.liquidation)
    expect(slippage).toBe(Math.abs(fill.price - best))
  })

  it('shows slippage from the best price and the Levels walked', () => {
    const estimate = estimateTicket(
      createPaperAccount(),
      tight(),
      order({ size: { units: 2 * BTC + BTC / 2 } }),
    ).order
    // 1 BTC at 100.00, 1 at 100.01, 0.5 at 100.10: average 100.024, so 100.02.
    expect(estimate).toMatchObject({
      filled: true,
      best: 10000,
      price: 10002,
      slippage: 2,
      levels: 3,
    })
  })

  it('counts what a reducing Order releases, and the liquidation price of what is left', () => {
    const account = createPaperAccount()
    const state = tight()
    placeMarketOrder(account, state, order({ size: { units: BTC }, leverage: 5 }))
    const estimate = estimateTicket(
      account,
      state,
      order({ side: 'sell', size: { units: BTC / 2 } }),
    )
    // Reducing sets nothing aside.
    expect(estimate.order).toMatchObject({ filled: true, margin: 0 })
    placeMarketOrder(account, state, order({ side: 'sell', size: { units: BTC / 2 } }))
    expect(estimate.order).toMatchObject({
      liquidation: valueAccount(account, state).positions[0]!.liquidation,
    })
  })

  it.each([
    ['under $10', order({ size: { usd: usd(9.99) } }), 'An Order must be at least $10.'],
    ['under $10 in BTC', order({ size: { units: BTC / 20 } }), 'An Order must be at least $10.'],
    [
      'over what is available',
      order({ size: { usd: usd(10_001) } }),
      'This Order needs more than the available balance.',
    ],
    [
      'thinner than the Book',
      order({ size: { units: 13 * BTC } }),
      'The Book is too thin to fill this size.',
    ],
  ])('refuses an Order %s with the reason placing gives', (_, typed, reason) => {
    const account = createPaperAccount()
    const state = reason.includes('balance') ? deep() : tight()
    expect(estimateTicket(account, state, typed).order).toEqual({ filled: false, reason })
    expect(placeMarketOrder(account, state, typed)).toEqual({ filled: false, reason })
  })

  it('estimates nothing with no size typed, but still gives the most the balance allows', () => {
    const estimate = estimateTicket(createPaperAccount(), tight(), blank())
    expect(estimate.order).toBeNull()
    expect(estimate.max).not.toBeNull()
  })

  it.each([1, 3, 10])(
    'sizes 100%% at %ix so that it fills, margin and fee within the balance',
    (leverage) => {
      const state = deep()
      const account = createPaperAccount()
      const { max } = estimateTicket(account, state, blank(leverage))
      if (!max) throw new Error('expected a max')
      // $10,000 × leverage ÷ (1 + 0.05% × leverage), to the cent below.
      expect(max.usd).toBeLessThanOrEqual(
        Math.floor((usd(10_000) * leverage) / (1 + 0.0005 * leverage)),
      )
      expect(max.usd).toBeGreaterThan(usd(10_000) * leverage * 0.99)
      expect(max.usd % 10_000).toBe(0)
      const byUsd = structuredClone(account)
      expect(
        placeMarketOrder(byUsd, state, order({ size: { usd: max.usd }, leverage })),
      ).toMatchObject({
        filled: true,
      })
      expect(
        placeMarketOrder(account, state, order({ size: { units: max.units }, leverage })),
      ).toMatchObject({
        filled: true,
        size: max.units,
      })
      expect(account.balance).toBeGreaterThanOrEqual(0)
    },
  )

  it('gives no max and refuses while the Book is Stale', () => {
    const state = tight()
    applyEvent(state, { kind: 'stale', receivedAt: 1, reason: 'gap' })
    const estimate = estimateTicket(createPaperAccount(), state, order({ size: { usd: usd(50) } }))
    expect(estimate).toEqual({
      max: null,
      order: { filled: false, reason: 'The Book is Stale: Orders wait until it is rebuilt.' },
    })
  })
})

describe('the ticket estimate against an opposite Position', () => {
  it('sizes 100% to close the Position and open what the balance allows the other way', () => {
    const state = deep()
    const account = createPaperAccount()
    placeMarketOrder(account, state, order({ size: { usd: usd(9_000) } }))
    const held = account.positions['BTC-USD']!.size
    const { max } = estimateTicket(account, state, { ...blank(), side: 'sell' })
    if (!max) throw new Error('expected a max')
    // About 90 BTC to close and nearly 10 more with the $999 left.
    expect(max.units).toBeGreaterThan(held + 9 * BTC)
    const sell = order({ side: 'sell', size: { units: max.units } })
    expect(placeMarketOrder(account, state, sell)).toMatchObject({ filled: true, size: max.units })
    expect(account.positions['BTC-USD']).toMatchObject({ side: 'short' })
    expect(account.balance).toBeGreaterThanOrEqual(0)
  })
})

describe('the ticket estimate for a limit Order (spec story 11)', () => {
  const limit = (price: number | null, o: Partial<Ticket> = {}): Ticket => ({
    ...blank(),
    price,
    size: { usd: usd(99) },
    ...o,
  })

  it('estimates nothing until a limit price is typed', () => {
    expect(estimateTicket(createPaperAccount(), tight(), limit(null)).order).toBeNull()
  })

  it('sizes a resting Order at its limit price, with the maker fee, margin and liquidation price', () => {
    const account = createPaperAccount()
    const state = tight()
    const typed = limit(9900, { leverage: 10 })
    const estimate = estimateTicket(account, state, typed).order
    expect(estimate).toMatchObject({
      filled: true,
      size: BTC,
      price: 9900,
      notional: usd(99),
      fee: usd(0.0198),
      margin: usd(9.9),
      rests: BTC,
      levels: 0,
    })
    // The same as placing it and a Trade printing through it.
    placeLimitOrder(account, state, { ...typed, price: 9900, size: { usd: usd(99) } }, 0)
    applyMarketEvent(account, state, {
      kind: 'trade',
      seq: 0,
      receivedAt: 0,
      market: 'BTC-USD',
      tradeId: 1,
      price: 9899,
      size: 1,
      side: 'sell',
      time: 0,
    })
    const position = valueAccount(account, state).positions[0]!
    expect(estimate).toMatchObject({ liquidation: position.liquidation, margin: position.margin })
  })

  it('charges the taker fee on the part that crosses the Book and the maker fee on the rest', () => {
    const typed = limit(10001, { size: { units: 3 * BTC } })
    const estimate = estimateTicket(createPaperAccount(), tight(), typed).order
    // 1 BTC at 100.00 and 1 at 100.01 cross as taker; 1 rests at 100.01 as maker.
    expect(estimate).toMatchObject({
      filled: true,
      size: 3 * BTC,
      rests: BTC,
      levels: 2,
      fee: usd((100 + 100.01) * 0.0005 + 100.01 * 0.0002),
      margin: usd(100 + 100.01 + 100.01),
    })
  })

  it('refuses as placing would', () => {
    const typed = limit(9900, { size: { usd: usd(20_000) } })
    expect(estimateTicket(createPaperAccount(), tight(), typed).order).toEqual({
      filled: false,
      reason: 'This Order needs more than the available balance.',
    })
  })

  it('sizes 100% at the limit price', () => {
    const { max } = estimateTicket(createPaperAccount(), deep(), limit(5000, { size: null }))
    if (!max) throw new Error('expected a max')
    // About $9,995 at 50.00: nearly 200 BTC, twice what it buys at the market's 100.00.
    expect(max.units).toBeGreaterThan(199 * BTC)
    expect(max.units).toBeLessThan(200 * BTC)
  })
})
