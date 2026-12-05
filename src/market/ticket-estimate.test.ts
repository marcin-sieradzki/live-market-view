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
import { percentOf, pnlClosedAt, priceForPercent, priceForPnl, type Held } from './exit-math.ts'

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
    const { slippage, best, margin, liquidation, position: left, ...same } = estimate
    expect(same).toEqual(fill)
    const position = valueAccount(account, state).positions[0]!
    expect(left).toMatchObject({ size: position.size, cost: position.cost, fees: position.fees })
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

describe('exit units: price, % and P&L $ (ADR 0019)', () => {
  const steps = { price: '0.01', size: '0.00000001' }
  /** 1 BTC bought at 100.00 as a taker: $100 cost, $0.05 to open. */
  const long: Held = { side: 'long', size: BTC, cost: usd(100), margin: usd(100), fees: usd(0.05) }
  /** 1 BTC sold at 99.99 as a taker: 0.05% of $99.99 to open. */
  const short: Held = {
    side: 'short',
    size: BTC,
    cost: usd(99.99),
    margin: usd(99.99),
    fees: usd(0.049995),
  }

  it('gives the estimate the Position the Order would leave, to convert from', () => {
    const ticket: Ticket = { ...blank(), size: { units: BTC } }
    expect(estimateTicket(createPaperAccount(), tight(), ticket).order).toMatchObject({
      price: 10000,
      position: long,
    })
    const sell: Ticket = { ...ticket, side: 'sell' }
    expect(estimateTicket(createPaperAccount(), tight(), sell).order).toMatchObject({
      price: 9999,
      position: short,
    })
  })

  it('adds the Order to a Position already held', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, deep(), order({ size: { units: BTC } }))
    const ticket: Ticket = { ...blank(), size: { units: BTC } }
    expect(estimateTicket(account, deep(), ticket).order).toMatchObject({
      position: { side: 'long', size: 2 * BTC, cost: usd(200), fees: usd(0.1) },
    })
  })

  it('reads % as the price move from the fill, without leverage, both ways', () => {
    expect(priceForPercent(10000, 100)).toBe(10100)
    expect(priceForPercent(10000, -250)).toBe(9750)
    // 1% of 99.99 is 0.9999: to the nearest tick.
    expect(priceForPercent(9999, -100)).toBe(9899)
    expect(percentOf(10000, 10100)).toBe(100)
    expect(percentOf(10000, 9750)).toBe(-250)
    expect(percentOf(9999, 9899)).toBe(-100)
  })

  it('works out a long’s P&L at a price after both fees, and the price for a P&L', () => {
    // Up $5, less $0.05 to open and 0.05% of $105 to close.
    expect(pnlClosedAt(long, 10500, steps)).toBe(usd(5 - 0.05 - 0.0525))
    expect(priceForPnl(long, usd(4.8975), steps)).toBe(10500)
    // $5 after fees needs $105.05 over 99.95%: 105.1026, so 105.10 to the tick.
    expect(priceForPnl(long, usd(5), steps)).toBe(10510)
    // Losing $5 after fees: $95.05 over 99.95% is 95.0975.
    expect(priceForPnl(long, usd(-5), steps)).toBe(9510)
    expect(pnlClosedAt(long, 9510, steps)).toBe(usd(-4.9 - 0.05 - 0.04755))
  })

  it('works out a short’s the other way round', () => {
    // Bought back at 94.89: $5.10 kept, less $0.049995 to open and 0.05% of $94.89.
    expect(pnlClosedAt(short, 9489, steps)).toBe(usd(5.1 - 0.049995 - 0.047445))
    // $5 after fees: $94.940005 over 100.05% is 94.8926.
    expect(priceForPnl(short, usd(5), steps)).toBe(9489)
    // Losing $5: $104.940005 over 100.05% is 104.8876.
    expect(priceForPnl(short, usd(-5), steps)).toBe(10489)
  })

  it('never loses more than the margin, as a close would not', () => {
    const leveraged: Held = { ...long, margin: usd(10) }
    expect(pnlClosedAt(leveraged, 5000, steps)).toBe(usd(-10 - 0.05))
  })

  it('has no price for a P&L no price can make', () => {
    expect(priceForPnl(long, usd(-200), steps)).toBeNull()
    expect(priceForPnl(short, usd(200), steps)).toBeNull()
  })
})
