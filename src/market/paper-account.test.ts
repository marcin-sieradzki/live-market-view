import { describe, expect, it } from 'vitest'
import {
  applyEvent,
  createMarketState,
  type MarketEvent,
  type MarketState,
} from './market-state.ts'
import {
  type PaperAccount,
  applyMarketEvent,
  closePosition,
  createPaperAccount,
  placeMarketOrder,
  setExits,
  valueAccount,
  STARTING_BALANCE,
  HISTORY_LENGTH,
  placeLimitOrder,
} from './paper-account.ts'

/** Money is in millionths of a dollar. */
const usd = (dollars: number) => Math.round(dollars * 1_000_000)
/** BTC-USD ticks are 0.01 and size units 0.00000001 BTC. */
const BTC = 100_000_000

let seq = 0
function bookOf(bids: number[], asks: number[]): MarketState {
  const state = createMarketState()
  const events: MarketEvent[] = [
    {
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    },
    {
      kind: 'book',
      seq: ++seq,
      receivedAt: 0,
      market: 'BTC-USD',
      snapshot: true,
      bids,
      asks,
    },
  ]
  for (const event of events) applyEvent(state, event)
  return state
}

/** Bid 99.99 and ask 100.00, one BTC at each, and more further out. */
const tight = () =>
  bookOf([9999, BTC, 9998, BTC, 9990, 10 * BTC], [10000, BTC, 10001, BTC, 10010, 10 * BTC])

describe('the Paper account', () => {
  it('starts with $10,000 and nothing open', () => {
    const value = valueAccount(createPaperAccount(), tight())
    expect(STARTING_BALANCE).toBe(usd(10_000))
    expect(value).toEqual({
      balance: usd(10_000),
      equity: usd(10_000),
      unrealised: 0,
      positions: [],
      history: [],
      stats: expect.objectContaining({ trades: 0 }),
      orders: [],
    })
  })

  it('fills a small market buy at the best ask and pays the 0.05% taker fee', () => {
    const account = createPaperAccount()
    const result = placeMarketOrder(account, tight(), {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(50) },
    })
    // $50 at 100.00 is 0.5 BTC; the fee is 0.05% of $50, 2.5 cents.
    expect(result).toEqual({
      filled: true,
      market: 'BTC-USD',
      side: 'buy',
      size: BTC / 2,
      price: 10000,
      notional: usd(50),
      fee: usd(0.025),
      levels: 1,
    })
    const value = valueAccount(account, tight())
    expect(value.balance).toBe(usd(10_000 - 50 - 0.025))
    expect(value.positions).toEqual([
      {
        market: 'BTC-USD',
        side: 'long',
        size: BTC / 2,
        leverage: 1,
        entry: 10000,
        // Mid 99.995 rounds to 100.00 on screen; P&L uses it exactly: 0.5 × −0.005.
        mid: 10000,
        margin: usd(50),
        cost: usd(50),
        fees: usd(0.025),
        unrealised: usd(-0.0025),
        liquidation: null,
        takeProfit: null,
        stopLoss: null,
        atTakeProfit: null,
        atStopLoss: null,
        // 0.5 BTC: $50.025 with the fee to open, over the 99.95% a close keeps.
        breakeven: 10011,
      },
    ])
    expect(value.unrealised).toBe(usd(-0.0025))
    expect(value.equity).toBe(usd(10_000 - 0.025 - 0.0025))
  })

  it('walks the Book Level by Level, paying slippage on size', () => {
    const account = createPaperAccount()
    // $250.06: 1 BTC at 100.00, 1 BTC at 100.01, then 0.5 BTC at 100.10.
    const result = placeMarketOrder(account, tight(), {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(250.06) },
    })
    expect(result).toMatchObject({
      filled: true,
      size: 2.5 * BTC,
      notional: usd(250.06),
      levels: 3,
    })
    // Average 100.024 rounds to the tick on screen.
    expect(valueAccount(account, tight()).positions[0]?.entry).toBe(10002)
  })

  it('rounds a USD size down to the size increment, never spending more than asked', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, BTC], [30000, 10 * BTC])
    // $10 at 300.00 is 0.0333… BTC: 3,333,333 units, $9.999999.
    const result = placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(10) },
    })
    expect(result).toMatchObject({ size: 3_333_333, notional: 9_999_999 })
  })

  it('sells short into the bids', () => {
    const account = createPaperAccount()
    const result = placeMarketOrder(account, tight(), {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(99.99) },
    })
    expect(result).toMatchObject({ filled: true, size: BTC, price: 9999, notional: usd(99.99) })
    expect(valueAccount(account, tight()).positions[0]).toMatchObject({
      side: 'short',
      size: BTC,
      margin: usd(99.99),
      // Mid 99.995 against entry 99.99: a short is down half a cent.
      unrealised: usd(-0.005),
    })
  })

  it('adds to a Position, its entry the average of both Fills', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    const higher = bookOf([10099, BTC], [10100, 10 * BTC])
    placeMarketOrder(account, higher, { market: 'BTC-USD', side: 'buy', size: { usd: usd(101) } })
    const value = valueAccount(account, higher)
    expect(value.positions).toHaveLength(1)
    // 1 BTC at 100.00 and 1 BTC at 101.00: entry 100.50, margin $201.
    expect(value.positions[0]).toMatchObject({ size: 2 * BTC, entry: 10050, margin: usd(201) })
    expect(value.balance).toBe(usd(10_000 - 201 - 0.05 - 0.0505))
  })

  it('closes a Position at market, returning its margin and realising P&L after fees', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    const up = bookOf([10500, 10 * BTC], [10501, BTC])
    const result = closePosition(account, up, 'BTC-USD')
    expect(result).toMatchObject({ filled: true, side: 'sell', size: BTC, notional: usd(105) })
    const value = valueAccount(account, up)
    expect(value.positions).toEqual([])
    // +$5 on the price, less $0.05 to open and $0.0525 to close.
    expect(value.balance).toBe(usd(10_000 + 5 - 0.05 - 0.0525))
    expect(value.equity).toBe(value.balance)
  })

  it('closes a short by buying it back', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(99.99) },
    })
    const down = bookOf([9000, BTC], [9001, 10 * BTC])
    expect(closePosition(account, down, 'BTC-USD')).toMatchObject({ side: 'buy', size: BTC })
    // Sold at 99.99, bought back at 90.01: +$9.98, less $0.049995 and $0.045005 in fees.
    expect(valueAccount(account, down).balance).toBe(usd(10_000 + 9.98 - 0.049995 - 0.045005))
  })

  it('reduces a Position with a smaller Order on the other side, and flips with a larger one', () => {
    const account = createPaperAccount()
    const deep = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, deep, { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    placeMarketOrder(account, deep, { market: 'BTC-USD', side: 'sell', size: { usd: usd(49.995) } })
    expect(valueAccount(account, deep).positions[0]).toMatchObject({
      side: 'long',
      size: BTC / 2,
      margin: usd(50),
      entry: 10000,
    })
    // 1.5 BTC: half closes the long, one opens a short.
    placeMarketOrder(account, deep, {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(149.985) },
    })
    expect(valueAccount(account, deep).positions[0]).toMatchObject({
      side: 'short',
      size: BTC,
      entry: 9999,
      margin: usd(99.99),
    })
  })

  it('refuses an Order under $10, one it cannot afford, and one the Book is too thin for', () => {
    const account = createPaperAccount()
    const deep = bookOf([9999, 1000 * BTC], [10000, 1000 * BTC])
    const order = (dollars: number) =>
      placeMarketOrder(account, deep, {
        market: 'BTC-USD',
        side: 'buy',
        size: { usd: usd(dollars) },
      })
    expect(order(9.99)).toEqual({ filled: false, reason: 'An Order must be at least $10.' })
    expect(order(10_000)).toEqual({
      filled: false,
      reason: 'This Order needs more than the available balance.',
    })
    const thin = bookOf([9999, BTC], [10000, BTC])
    expect(
      placeMarketOrder(account, thin, { market: 'BTC-USD', side: 'buy', size: { usd: usd(500) } }),
    ).toEqual({ filled: false, reason: 'The Book is too thin to fill this size.' })
    expect(valueAccount(account, tight()).balance).toBe(usd(10_000))
  })

  it('refuses a market Order while the Book is Stale or not yet received', () => {
    const account = createPaperAccount()
    const state = tight()
    applyEvent(state, { kind: 'stale', receivedAt: 1, reason: 'gap' })
    const buy = { market: 'BTC-USD', side: 'buy', size: { usd: usd(50) } } as const
    expect(placeMarketOrder(account, state, buy)).toEqual({
      filled: false,
      reason: 'The Book is Stale: Orders wait until it is rebuilt.',
    })
    expect(placeMarketOrder(account, createMarketState(), buy)).toEqual({
      filled: false,
      reason: 'The Book has not arrived yet.',
    })
  })

  it('keeps money exact over a thousand round trips', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    for (let i = 0; i < 1000; i += 1) {
      placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: usd(10) } })
      closePosition(account, state, 'BTC-USD')
    }
    // Each trip: $0.001 of Spread, $0.005 to open and $0.0049995 to close, rounded to $0.005.
    expect(valueAccount(account, state).balance).toBe(usd(10_000 - 11))
  })

  it('walks a real-sized Book with outlier prices and sizes past 2^32 exactly', () => {
    const state = createMarketState()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    // As the Recording tests' real-shaped Book: 18,000 Levels a side about 56,150.00, a tenth of
    // them past 2^32 size units (42.9 BTC), and asks at 30,000,000.00 and 37,917,019.58.
    const mid = 5_615_000
    const bids: number[] = []
    const asks: number[] = []
    for (let i = 1; i <= 18_000; i += 1) {
      const size = i % 10 === 0 ? 4_500_000_000 + i : 9_000_000 + i
      bids.push(mid - i, size)
      asks.push(mid + i, size)
    }
    asks.push(3_000_000_000, 100, 3_791_701_958, 5_000)
    applyEvent(state, {
      kind: 'book',
      seq: ++seq,
      receivedAt: 0,
      market: 'BTC-USD',
      snapshot: true,
      bids,
      asks,
    })
    const account = createPaperAccount()
    const result = placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(9_000) },
    })
    expect(result.filled).toBe(true)
    if (!result.filled) return
    expect(result.notional).toBeLessThanOrEqual(usd(9_000))
    expect(result.notional).toBeGreaterThan(usd(8_999.99))
    closePosition(account, state, 'BTC-USD')
    const value = valueAccount(account, state)
    expect(Number.isSafeInteger(value.balance)).toBe(true)
    expect(value.balance).toBeLessThan(usd(10_000))
  })
})

/** Applies a Book event to market state and then to the account, as the worker does. */
function feedBook(
  account: ReturnType<typeof createPaperAccount>,
  state: MarketState,
  bids: number[],
  asks: number[],
  {
    market = 'BTC-USD',
    snapshot = true,
  }: { market?: 'BTC-USD' | 'ETH-USD'; snapshot?: boolean } = {},
) {
  const event: MarketEvent = {
    kind: 'book',
    seq: ++seq,
    receivedAt: 0,
    market,
    snapshot,
    bids,
    asks,
  }
  applyEvent(state, event)
  return applyMarketEvent(account, state, event)
}

describe('leverage and margin', () => {
  it('sets aside size × price ÷ leverage as the Position’s margin', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(500) },
      leverage: 5,
    })
    const value = valueAccount(account, state)
    // 5 BTC at 100.00 is $500; at 5x, $100 of margin. The fee is on the whole $500.
    expect(value.positions[0]).toMatchObject({ size: 5 * BTC, leverage: 5, margin: usd(100) })
    expect(value.balance).toBe(usd(10_000 - 100 - 0.25))
  })

  it('lets leverage reach a size the balance alone could not', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 1000 * BTC], [10000, 1000 * BTC])
    const buy = (leverage: number) =>
      placeMarketOrder(account, state, {
        market: 'BTC-USD',
        side: 'buy',
        size: { usd: usd(50_000) },
        leverage,
      })
    expect(buy(4)).toMatchObject({ filled: false })
    expect(buy(10)).toMatchObject({ filled: true, notional: usd(50_000) })
    expect(valueAccount(account, state).positions[0]?.margin).toBe(usd(5_000))
  })

  it('refuses leverage outside 1x to 10x', () => {
    const account = createPaperAccount()
    const state = tight()
    for (const leverage of [0, 11, 2.5]) {
      expect(
        placeMarketOrder(account, state, {
          market: 'BTC-USD',
          side: 'buy',
          size: { usd: usd(50) },
          leverage,
        }),
      ).toEqual({ filled: false, reason: 'Leverage is a whole number from 1x to 10x.' })
    }
  })

  it('adds to a Position at its own leverage, and opens a flipped one at the Order’s', () => {
    const account = createPaperAccount()
    const deep = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    const order = (side: 'buy' | 'sell', dollars: number, leverage: number) =>
      placeMarketOrder(account, deep, {
        market: 'BTC-USD',
        side,
        size: { usd: usd(dollars) },
        leverage,
      })
    order('buy', 100, 2)
    order('buy', 100, 5)
    expect(valueAccount(account, deep).positions[0]).toMatchObject({
      size: 2 * BTC,
      leverage: 2,
      margin: usd(100),
    })
    // 3 BTC: two close the long, one opens a short at 4x.
    order('sell', 299.97, 4)
    expect(valueAccount(account, deep).positions[0]).toMatchObject({
      side: 'short',
      size: BTC,
      leverage: 4,
      margin: usd(24.9975),
    })
  })
})

describe('the liquidation price', () => {
  it('is where margin left meets 0.5% of the size at the Mid price', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(100) },
      leverage: 10,
    })
    // Long 1 BTC from 100.00 with $10 of margin: 10 + (P − 100) < 0.005 P below P = 90.4523.
    expect(valueAccount(account, state).positions[0]?.liquidation).toBe(9045)
  })

  it('is above the entry for a short', () => {
    const account = createPaperAccount()
    const state = bookOf([10000, 10 * BTC], [10001, 10 * BTC])
    placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(100) },
      leverage: 10,
    })
    // Short 1 BTC from 100.00 with $10: 10 + (100 − P) < 0.005 P above P = 109.4527.
    expect(valueAccount(account, state).positions[0]?.liquidation).toBe(10946)
  })

  it('does not exist for an unleveraged long', () => {
    const account = createPaperAccount()
    const state = tight()
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    expect(valueAccount(account, state).positions[0]?.liquidation).toBeNull()
  })
})

describe('Liquidation', () => {
  /** Long 1 BTC from 100.00 at 10x: $10 of margin, $0.05 fee, liquidated below a Mid of 90.4523. */
  function leveragedLong() {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(100) },
      leverage: 10,
    })
    return { account, state }
  }

  it('leaves the Position while the Mid price stays above the liquidation price', () => {
    const { account, state } = leveragedLong()
    expect(feedBook(account, state, [9045, 10 * BTC], [9047, 10 * BTC])).toEqual([])
    expect(valueAccount(account, state).positions).toHaveLength(1)
  })

  it('closes against the Book when the Mid price crosses it, returning what margin is left', () => {
    const { account, state } = leveragedLong()
    // Mid 90.45, though the last Trade may be anywhere: the Mid price decides.
    const closed = feedBook(account, state, [9044, BTC / 2, 9040, 10 * BTC], [9046, 10 * BTC])
    // Sold 0.5 BTC at 90.44 and 0.5 at 90.40: $90.42, fee $0.04521, loss $9.58.
    expect(closed).toEqual([
      {
        reason: 'liquidation',
        market: 'BTC-USD',
        side: 'long',
        size: BTC,
        price: 9042,
        fee: usd(0.04521),
        // After both fees, as the History has it.
        pnl: usd(-9.58 - 0.04521 - 0.05),
        returned: usd(10 - 9.58 - 0.04521),
      },
    ])
    const value = valueAccount(account, state)
    expect(value.positions).toEqual([])
    expect(value.balance).toBe(usd(10_000 - 0.05 - 9.58 - 0.04521))
  })

  it('liquidates a short when the Mid price rises through its liquidation price', () => {
    const account = createPaperAccount()
    const state = bookOf([10000, 10 * BTC], [10001, 10 * BTC])
    placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(100) },
      leverage: 10,
    })
    expect(feedBook(account, state, [10944, 10 * BTC], [10945, 10 * BTC])).toEqual([])
    expect(feedBook(account, state, [10946, 10 * BTC], [10947, 10 * BTC])).toMatchObject([
      { reason: 'liquidation', side: 'short', price: 10947 },
    ])
  })

  it('takes no more than the Position’s own margin when the price gaps through', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'ETH-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    feedBook(account, state, [9999, 10 * BTC], [10000, 10 * BTC], { market: 'ETH-USD' })
    placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(100) },
      leverage: 10,
    })
    placeMarketOrder(account, state, {
      market: 'ETH-USD',
      side: 'buy',
      size: { usd: usd(200) },
      leverage: 2,
    })
    const before = valueAccount(account, state)
    // BTC-USD falls to 80.00: $20 lost on $10 of margin.
    expect(feedBook(account, state, [8000, 10 * BTC], [8001, 10 * BTC])).toMatchObject([
      { reason: 'liquidation', market: 'BTC-USD', returned: 0 },
    ])
    const after = valueAccount(account, state)
    expect(after.balance).toBe(before.balance)
    expect(after.positions).toEqual([before.positions[1]])
  })

  it('touches only the Market whose Book changed', () => {
    const { account, state } = leveragedLong()
    applyEvent(state, {
      kind: 'increments',
      receivedAt: 0,
      market: 'ETH-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    expect(feedBook(account, state, [1, BTC], [2, BTC], { market: 'ETH-USD' })).toEqual([])
  })

  it('pauses while the Book is Stale and catches up when it is rebuilt', () => {
    const { account, state } = leveragedLong()
    const stale: MarketEvent = { kind: 'stale', receivedAt: 1, reason: 'gap' }
    applyEvent(state, stale)
    expect(applyMarketEvent(account, state, stale)).toEqual([])
    // An update on a Stale Book is not to be trusted.
    expect(
      feedBook(account, state, [9040, 10 * BTC], [9041, 10 * BTC], { snapshot: false }),
    ).toEqual([])
    expect(valueAccount(account, state).positions).toHaveLength(1)
    expect(feedBook(account, state, [9040, 10 * BTC], [9041, 10 * BTC])).toMatchObject([
      { reason: 'liquidation', price: 9040 },
    ])
  })

  it('marks a Position\u2019s prices paused while its Book is Stale, and not once it is rebuilt', () => {
    const { account, state } = leveragedLong()
    expect(valueAccount(account, state).positions[0]?.paused).toBeUndefined()
    applyEvent(state, { kind: 'stale', receivedAt: 1, reason: 'gap' })
    expect(valueAccount(account, state).positions[0]).toMatchObject({ paused: true })
    feedBook(account, state, [9990, 10 * BTC], [9991, 10 * BTC])
    expect(valueAccount(account, state).positions[0]?.paused).toBeUndefined()
  })
})

describe('Take-profit and Stop-loss on the Paper account', () => {
  let tradeId = 0
  /** A Trade at this price reaching the account, as the Session passes it on. */
  const checkExits = (account: PaperAccount, state: MarketState, price: number) =>
    applyMarketEvent(account, state, {
      kind: 'trade',
      seq: 0,
      receivedAt: 0,
      market: 'BTC-USD',
      tradeId: ++tradeId,
      price,
      size: 1,
      side: 'buy',
      time: 0,
    })[0] ?? null
  const buyWithExits = (exits: { takeProfit?: number; stopLoss?: number }) => {
    const account = createPaperAccount()
    const result = placeMarketOrder(account, tight(), {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(100) },
      ...exits,
    })
    return { account, result }
  }

  it('sets them from the Order and shows them on the Position', () => {
    const { account, result } = buyWithExits({ takeProfit: 10500, stopLoss: 9500 })
    expect(result.filled).toBe(true)
    expect(valueAccount(account, tight()).positions[0]).toMatchObject({
      takeProfit: 10500,
      stopLoss: 9500,
      // Closed there: ±$5 on the price, less $0.05 to open and the 0.05% to close.
      atTakeProfit: usd(5 - 0.05 - 0.0525),
      atStopLoss: usd(-5 - 0.05 - 0.0475),
    })
  })

  it('refuses an Order whose Take-profit or Stop-loss is on the wrong side of the Mid price', () => {
    expect(buyWithExits({ takeProfit: 9990 }).result).toEqual({
      filled: false,
      reason: "A long's Take-profit must be above the Mid price.",
    })
    expect(buyWithExits({ stopLoss: 10001 }).result).toEqual({
      filled: false,
      reason: "A long's Stop-loss must be below the Mid price.",
    })
    const account = createPaperAccount()
    expect(
      placeMarketOrder(account, tight(), {
        market: 'BTC-USD',
        side: 'sell',
        size: { usd: usd(99.99) },
        takeProfit: 10100,
      }),
    ).toEqual({ filled: false, reason: "A short's Take-profit must be below the Mid price." })
    expect(valueAccount(account, tight()).balance).toBe(usd(10_000))
  })

  it('triggers the Take-profit on a Trade at its price and closes by walking the Book', () => {
    const { account } = buyWithExits({ takeProfit: 10500, stopLoss: 9500 })
    // The Mid moves past the Take-profit, but no Trade has printed there: nothing happens.
    const up = bookOf([10600, 10 * BTC], [10601, 10 * BTC])
    expect(checkExits(account, up, 10499)).toBeNull()
    expect(valueAccount(account, up).positions).toHaveLength(1)
    const exit = checkExits(account, up, 10500)
    // Closed against the Book's bid of 106.00, not at the Take-profit's 105.00.
    expect(exit).toMatchObject({
      reason: 'take-profit',
      side: 'long',
      size: BTC,
      price: 10600,
      pnl: usd(6 - 0.05 - 0.053),
    })
    expect(valueAccount(account, up).positions).toEqual([])
    // +$6, less $0.05 to open and $0.053 to close.
    expect(valueAccount(account, up).balance).toBe(usd(10_000 + 6 - 0.05 - 0.053))
  })

  it('triggers the Stop-loss on a Trade, not on the Mid price', () => {
    const { account } = buyWithExits({ takeProfit: 10500, stopLoss: 9500 })
    const down = bookOf([9400, 10 * BTC], [9401, 10 * BTC])
    expect(checkExits(account, down, 9501)).toBeNull()
    expect(checkExits(account, down, 9450)).toMatchObject({
      reason: 'stop-loss',
      side: 'long',
      price: 9400,
    })
    expect(valueAccount(account, down).positions).toEqual([])
  })

  it("triggers a short's exits on the other side", () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(99.99) },
      takeProfit: 9000,
      stopLoss: 10500,
    })
    const book = bookOf([10600, 10 * BTC], [10601, 10 * BTC])
    expect(checkExits(account, book, 10499)).toBeNull()
    expect(checkExits(account, book, 10500)).toMatchObject({
      reason: 'stop-loss',
      side: 'short',
      price: 10601,
    })
    const again = createPaperAccount()
    placeMarketOrder(again, tight(), {
      market: 'BTC-USD',
      side: 'sell',
      size: { usd: usd(99.99) },
      takeProfit: 9000,
    })
    expect(checkExits(again, book, 9000)).toMatchObject({ reason: 'take-profit' })
  })

  it('stays armed while the Book cannot take the close, and closes on a later Trade', () => {
    const { account } = buyWithExits({ stopLoss: 9500 })
    const stale = bookOf([9400, 10 * BTC], [9401, 10 * BTC])
    applyEvent(stale, { kind: 'stale', receivedAt: 1, reason: 'gap' })
    expect(checkExits(account, stale, 9400)).toBeNull()
    expect(valueAccount(account, stale).positions).toHaveLength(1)
    expect(checkExits(account, bookOf([9300, BTC], [9301, BTC]), 9300)).toMatchObject({
      reason: 'stop-loss',
    })
  })

  it('edits and clears them on an open Position', () => {
    const { account } = buyWithExits({})
    const state = tight()
    expect(valueAccount(account, state).positions[0]).toMatchObject({
      takeProfit: null,
      stopLoss: null,
    })
    expect(
      setExits(account, state, { market: 'BTC-USD', takeProfit: 11000, stopLoss: null }),
    ).toEqual({ set: true })
    expect(checkExits(account, state, 9000)).toBeNull()
    expect(
      setExits(account, state, { market: 'BTC-USD', takeProfit: 11000, stopLoss: 9900 }),
    ).toEqual({ set: true })
    expect(valueAccount(account, state).positions[0]).toMatchObject({
      takeProfit: 11000,
      stopLoss: 9900,
    })
    expect(
      setExits(account, state, { market: 'BTC-USD', takeProfit: 9000, stopLoss: 9900 }),
    ).toEqual({ set: false, reason: "A long's Take-profit must be above the Mid price." })
    expect(
      setExits(account, state, { market: 'BTC-USD', takeProfit: null, stopLoss: null }),
    ).toEqual({ set: true })
    expect(checkExits(account, state, 1)).toBeNull()
    expect(checkExits(account, state, 1_000_000)).toBeNull()
    expect(setExits(account, state, { market: 'ETH-USD', takeProfit: 1, stopLoss: null })).toEqual({
      set: false,
      reason: 'There is no ETH-USD Position.',
    })
  })

  it('keeps them when the Position grows or shrinks, and drops them when it flips', () => {
    const deep = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    const account = createPaperAccount()
    const order = (side: 'buy' | 'sell', dollars: number) =>
      placeMarketOrder(account, deep, { market: 'BTC-USD', side, size: { usd: usd(dollars) } })
    placeMarketOrder(account, deep, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(100) },
      takeProfit: 10500,
      stopLoss: 9500,
    })
    order('buy', 100)
    order('sell', 49.995)
    expect(valueAccount(account, deep).positions[0]).toMatchObject({
      takeProfit: 10500,
      stopLoss: 9500,
    })
    order('sell', 299.97)
    expect(valueAccount(account, deep).positions[0]).toMatchObject({
      side: 'short',
      takeProfit: null,
      stopLoss: null,
    })
  })

  it('refuses exits on an Order that only reduces the Position', () => {
    const deep = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    const account = createPaperAccount()
    placeMarketOrder(account, deep, { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    expect(
      placeMarketOrder(account, deep, {
        market: 'BTC-USD',
        side: 'sell',
        size: { usd: usd(49.995) },
        takeProfit: 9000,
      }),
    ).toEqual({
      filled: false,
      reason: 'Take-profit and Stop-loss go with an Order that opens or adds to a Position.',
    })
  })
})

describe('isolated margin on every close (ADR 0017)', () => {
  /** Long 1 BTC from 100.00 at 10x: $10 of margin, $0.05 fee, liquidation price 90.45. */
  function leveragedLong(stopLoss?: number) {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    const result = placeMarketOrder(account, state, {
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: usd(100) },
      leverage: 10,
      ...(stopLoss === undefined ? {} : { stopLoss }),
    })
    return { account, state, result }
  }
  const gapped = () => bookOf([8000, 10 * BTC], [8001, 10 * BTC])
  const trade = (account: PaperAccount, state: MarketState, price: number) =>
    applyMarketEvent(account, state, {
      kind: 'trade',
      seq: 0,
      receivedAt: 0,
      market: 'BTC-USD',
      tradeId: 1,
      price,
      size: 1,
      side: 'sell',
      time: 0,
    })

  it('caps a Stop-loss filled past the liquidation price at the Position’s margin', () => {
    const { account } = leveragedLong(9100)
    const before = valueAccount(account, gapped()).balance
    // The price gaps to 80.00: the Stop-loss fills there, $20 lost on $10 of margin.
    const [closed] = trade(account, gapped(), 8000)
    expect(closed).toMatchObject({ reason: 'stop-loss', returned: 0, pnl: usd(-10 - 0.05) })
    expect(valueAccount(account, gapped()).balance).toBe(before)
    expect(account.history.at(-1)?.pnl).toBe(usd(-10 - 0.05))
  })

  it('caps a manual close past the liquidation price at the Position’s margin', () => {
    const { account } = leveragedLong()
    const before = account.balance
    const result = closePosition(account, gapped(), 'BTC-USD')
    expect(result).toMatchObject({ filled: true, pnl: usd(-10 - 0.05) })
    expect(account.balance).toBe(before)
  })

  it('refuses a Stop-loss beyond the liquidation price, on an Order or on the Position', () => {
    expect(leveragedLong(9000).result).toEqual({
      filled: false,
      reason: "A long's Stop-loss must be above its liquidation price.",
    })
    const { account, state } = leveragedLong()
    expect(
      setExits(account, state, { market: 'BTC-USD', takeProfit: null, stopLoss: 9045 }),
    ).toEqual({ set: false, reason: "A long's Stop-loss must be above its liquidation price." })
    expect(
      setExits(account, state, { market: 'BTC-USD', takeProfit: null, stopLoss: 9046 }),
    ).toEqual({ set: true })
  })
})

describe('the History of closed trades (seam 7)', () => {
  it('records each close with entry, exit, fees, P&L after fees and why, even a reduce or flip', () => {
    const account = createPaperAccount()
    const deep = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, deep, { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    // Half the long closes at 99.99: half the $0.05 opening fee goes with it.
    placeMarketOrder(
      account,
      deep,
      { market: 'BTC-USD', side: 'sell', size: { usd: usd(49.995) } },
      1_000,
    )
    // 1.5 BTC: the other half closes, one BTC opens a short.
    placeMarketOrder(
      account,
      deep,
      { market: 'BTC-USD', side: 'sell', size: { usd: usd(149.985) } },
      2_000,
    )
    closePosition(account, deep, 'BTC-USD', 3_000)
    const half = {
      reason: 'manual',
      market: 'BTC-USD',
      side: 'long',
      size: BTC / 2,
      entry: 10000,
      exit: 9999,
      fees: usd(0.025 + 0.0249975),
      pnl: usd(-0.005 - 0.025 - 0.0249975),
    }
    expect(valueAccount(account, deep).history).toEqual([
      { ...half, at: 1_000 },
      { ...half, at: 2_000 },
      {
        reason: 'manual',
        market: 'BTC-USD',
        side: 'short',
        size: BTC,
        entry: 9999,
        exit: 10000,
        fees: usd(0.049995 + 0.05),
        pnl: usd(-0.01 - 0.049995 - 0.05),
        at: 3_000,
      },
    ])
    // Every dollar of fees and P&L is in the History once everything is closed.
    const total = account.history.reduce((sum, trade) => sum + trade.pnl, 0)
    expect(account.balance).toBe(STARTING_BALANCE + total)
  })

  it('says a Take-profit, a Stop-loss or a Liquidation closed it', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    const trade = (price: number, receivedAt: number) =>
      applyMarketEvent(account, state, {
        kind: 'trade',
        seq: 0,
        receivedAt,
        market: 'BTC-USD',
        tradeId: receivedAt,
        price,
        size: 1,
        side: 'buy',
        time: 0,
      })
    const buy = (exits: { takeProfit?: number; stopLoss?: number; leverage?: number }) =>
      placeMarketOrder(account, state, {
        market: 'BTC-USD',
        side: 'buy',
        size: { usd: usd(100) },
        ...exits,
      })
    buy({ takeProfit: 10005 })
    trade(10005, 10)
    buy({ stopLoss: 9990 })
    trade(9990, 20)
    buy({ leverage: 10 })
    // The Mid price gaps to 80.005: the whole $10 margin and the opening fee are lost, no more.
    const closed = feedBook(account, state, [8000, 10 * BTC], [8001, 10 * BTC])
    expect(closed).toMatchObject([{ reason: 'liquidation' }])
    expect(account.history.map((t) => t.reason)).toEqual([
      'take-profit',
      'stop-loss',
      'liquidation',
    ])
    expect(account.history[2]).toMatchObject({ exit: 8000, pnl: usd(-10 - 0.05) })
  })

  it('sizes a USD limit buy priced through the asks at the price it fills at, not its limit', () => {
    const account = createPaperAccount()
    // A slip of the keyboard: a limit of $1,000,000 against a $100 ask.
    const result = placeLimitOrder(
      account,
      tight(),
      { market: 'BTC-USD', side: 'buy', price: 100_000_000, size: { usd: usd(50) } },
      0,
    )
    // $50 is 0.5 BTC at the 100.00 it fills at, not 0.00005 BTC at the limit.
    expect(result).toMatchObject({ filled: true, size: BTC / 2, price: 10000 })
  })

  it('sizes a USD limit sell priced through the bids at the price it fills at, not its limit', () => {
    const account = createPaperAccount()
    const result = placeLimitOrder(
      account,
      tight(),
      { market: 'BTC-USD', side: 'sell', price: 1, size: { usd: usd(50) } },
      0,
    )
    // $50 at the 99.99 bid, rounded down to a size increment.
    expect(result).toMatchObject({ filled: true, size: 50_005_000, price: 9999 })
  })

  it('records a limit Order that closes a Position at its price, with the maker fee', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    placeLimitOrder(
      account,
      state,
      { market: 'BTC-USD', side: 'sell', price: 10100, size: { units: BTC } },
      0,
    )
    applyMarketEvent(account, state, {
      kind: 'trade',
      seq: 0,
      receivedAt: 50,
      market: 'BTC-USD',
      tradeId: 1,
      price: 10101,
      size: 1,
      side: 'buy',
      time: 0,
    })
    // Sold at 101.00 as maker: +$1, less $0.05 to open and 0.02% of $101 to close.
    expect(account.history).toEqual([
      {
        reason: 'manual',
        market: 'BTC-USD',
        side: 'long',
        size: BTC,
        entry: 10000,
        exit: 10100,
        fees: usd(0.05 + 0.0202),
        pnl: usd(1 - 0.05 - 0.0202),
        at: 50,
      },
    ])
    expect(account.balance).toBe(STARTING_BALANCE + usd(1 - 0.05 - 0.0202))
  })

  it('keeps the latest trades only, while the Stats count them all', () => {
    const account = createPaperAccount()
    const deep = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    for (let i = 0; i < HISTORY_LENGTH + 5; i += 1) {
      placeMarketOrder(account, deep, { market: 'BTC-USD', side: 'buy', size: { usd: usd(20) } })
      closePosition(account, deep, 'BTC-USD', i)
    }
    const value = valueAccount(account, deep)
    expect(value.history).toHaveLength(HISTORY_LENGTH)
    expect(value.history[0]?.at).toBe(5)
    expect(value.stats.trades).toBe(HISTORY_LENGTH + 5)
  })
})

describe('the Stats (seam 7)', () => {
  it('start empty', () => {
    expect(valueAccount(createPaperAccount(), tight()).stats).toEqual({
      trades: 0,
      wins: 0,
      best: null,
      worst: null,
      realised: 0,
      totalReturn: 0,
      peak: STARTING_BALANCE,
      maxDrawdown: 0,
    })
  })

  it('come from a known sequence of trades, with the max drawdown of marked-to-Mid equity', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    // Long 1 BTC at 100.00, then the Mid price rises to 109.995: equity peaks at $10,009.945.
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: usd(100) } })
    feedBook(account, state, [10999, 10 * BTC], [11000, 10 * BTC])
    closePosition(account, state, 'BTC-USD')
    // Short 1 BTC at 109.99; the Mid price rises to 119.995 and it closes at 120.00.
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'sell', size: { units: BTC } })
    feedBook(account, state, [11999, 10 * BTC], [12000, 10 * BTC])
    closePosition(account, state, 'BTC-USD')
    const win = usd(9.99 - 0.05 - 0.054995)
    const loss = usd(-10.01 - 0.054995 - 0.06)
    const peak = usd(10_009.945)
    const trough = STARTING_BALANCE + win + loss
    expect(valueAccount(account, state).stats).toEqual({
      trades: 2,
      wins: 1,
      best: win,
      worst: loss,
      realised: win + loss,
      totalReturn: win + loss,
      peak,
      // In millionths of the peak: $10.18499 below $10,009.945.
      maxDrawdown: Math.round(((peak - trough) * 1_000_000) / peak),
    })
    expect(Math.round(((peak - trough) * 1_000_000) / peak)).toBe(1017)
  })

  it('count unrealised P&L in the total return and the drawdown while a Position is open', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: usd(1_000) } })
    // 10 BTC long; the Mid price falls to 95.005, and recovers to 99.995.
    feedBook(account, state, [9500, 10 * BTC], [9501, 10 * BTC])
    feedBook(account, state, [9999, 10 * BTC], [10000, 10 * BTC])
    const stats = valueAccount(account, state).stats
    expect(stats.totalReturn).toBe(usd(-0.5 - 0.05))
    // Equity fell to $9,949.55: $50.45 under the $10,000 it started at.
    expect(stats.maxDrawdown).toBe(5045)
    expect(stats.trades).toBe(0)
  })

  it('leave the drawdown alone while the Book is Stale', () => {
    const account = createPaperAccount()
    const state = bookOf([9999, 10 * BTC], [10000, 10 * BTC])
    placeMarketOrder(account, state, { market: 'BTC-USD', side: 'buy', size: { usd: usd(1_000) } })
    applyEvent(state, { kind: 'stale', receivedAt: 0, reason: 'gap' })
    feedBook(account, state, [5000, 10 * BTC], [5001, 10 * BTC], { snapshot: false })
    // Only the $0.55 of the fee and the spread, from before the Book went Stale.
    expect(valueAccount(account, state).stats.maxDrawdown).toBe(55)
  })
})

describe('the Paper account across Markets (seam 7, ADR 0018)', () => {
  /** BTC-USD at 99.99/100.00, SOL-USD at 120.00/120.02, XRP-USD at 2.0000/2.0002: own increments. */
  function three(): MarketState {
    const state = createMarketState()
    const books: [MarketEvent & { kind: 'book' }, { price: string; size: string }][] = [
      [
        {
          kind: 'book',
          seq: 1,
          receivedAt: 0,
          market: 'BTC-USD',
          snapshot: true,
          bids: [9999, BTC],
          asks: [10000, BTC],
        },
        { price: '0.01', size: '0.00000001' },
      ],
      [
        {
          kind: 'book',
          seq: 2,
          receivedAt: 0,
          market: 'SOL-USD',
          snapshot: true,
          bids: [12000, 1e10],
          asks: [12002, 1e10],
        },
        { price: '0.01', size: '0.00000001' },
      ],
      [
        {
          kind: 'book',
          seq: 3,
          receivedAt: 0,
          market: 'XRP-USD',
          snapshot: true,
          bids: [20000, 1e10],
          asks: [20002, 1e10],
        },
        { price: '0.0001', size: '0.000001' },
      ],
    ]
    for (const [book, increments] of books) {
      applyEvent(state, { kind: 'increments', receivedAt: 0, market: book.market, increments })
      applyEvent(state, book)
    }
    return state
  }

  it('holds a Position in each of three Markets at once, each sized to its own increments', () => {
    const account = createPaperAccount()
    const state = three()
    for (const market of ['BTC-USD', 'SOL-USD', 'XRP-USD'] as const) {
      const result = placeMarketOrder(account, state, {
        market,
        side: 'buy',
        size: { usd: usd(100) },
      })
      expect(result.filled).toBe(true)
    }
    const value = valueAccount(account, state)
    expect(value.positions.map((p) => [p.market, p.size])).toEqual([
      ['BTC-USD', BTC],
      // $100 at 120.02 is 0.83319446… SOL, to its 0.00000001 increment.
      ['SOL-USD', 83_319_446],
      // $100 at 2.0002 is 49.995 XRP, to its 0.000001 increment.
      ['XRP-USD', 49_995_000],
    ])
  })

  it('sums equity and unrealised P&L over every Position', () => {
    const account = createPaperAccount()
    const state = three()
    for (const market of ['BTC-USD', 'SOL-USD', 'XRP-USD'] as const)
      placeMarketOrder(account, state, { market, side: 'buy', size: { usd: usd(100) } })
    const value = valueAccount(account, state)
    const unrealised = value.positions.reduce((sum, p) => sum + p.unrealised, 0)
    const margins = value.positions.reduce((sum, p) => sum + p.margin, 0)
    expect(value.positions.every((p) => p.unrealised < 0)).toBe(true)
    expect(value.unrealised).toBe(unrealised)
    expect(value.equity).toBe(value.balance + margins + unrealised)
    // Three buys at the ask, valued at the Mid price: half a tick lost on each, and the fees.
    expect(value.equity).toBeLessThan(usd(10_000))
    expect(value.equity).toBeGreaterThan(usd(10_000 - 1))
  })
  it('closes a Stop-loss in a Market not on screen, and names that Market (seam 7)', () => {
    const account = createPaperAccount()
    const state = three()
    placeMarketOrder(account, state, { market: 'SOL-USD', side: 'buy', size: { usd: usd(100) } })
    setExits(account, state, { market: 'SOL-USD', takeProfit: null, stopLoss: 11_900 })
    const done = applyMarketEvent(account, state, {
      kind: 'trade',
      seq: 9,
      receivedAt: 5,
      market: 'SOL-USD',
      tradeId: 77,
      price: 11_890,
      size: 1,
      side: 'sell',
      time: 5,
    })
    expect(done).toMatchObject([{ reason: 'stop-loss', market: 'SOL-USD' }])
  })
})

describe('Breakeven on the Paper account (ADR 0019)', () => {
  let tradeId = 0
  const tradeAt = (price: number): MarketEvent => ({
    kind: 'trade',
    seq: 0,
    receivedAt: 0,
    market: 'BTC-USD',
    tradeId: ++tradeId,
    price,
    size: 1,
    side: 'sell',
    time: 0,
  })
  const order = (side: 'buy' | 'sell') => ({
    market: 'BTC-USD' as const,
    side,
    size: { units: BTC },
  })
  const breakevenOf = (account: PaperAccount) =>
    valueAccount(account, tight()).positions[0]!.breakeven

  it('is above a long’s entry by both taker fees, on the first tick that loses nothing', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), order('buy'))
    // 1 BTC at 100.00 cost $0.05 to open. Closed at 100.10 it makes $0.10 less $0.05 and
    // $0.05005: a loss of $0.00005. At 100.11 it makes $0.11 less $0.05 and $0.050055.
    expect(breakevenOf(account)).toBe(10011)
  })

  it('is below a short’s entry by both taker fees', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), order('sell'))
    // 1 BTC sold at 99.99 cost $0.049995 to open. Bought back at 99.89 it keeps $0.10 less
    // $0.049995 and $0.049945: $0.00006. At 99.90 it would lose.
    expect(breakevenOf(account)).toBe(9989)
  })

  it('is nearer the entry when the Position opened as a maker', () => {
    const account = createPaperAccount()
    const state = tight()
    placeLimitOrder(account, state, { ...order('buy'), price: 9999 }, 0)
    applyMarketEvent(account, state, tradeAt(9998))
    // 1 BTC at 99.99 cost 0.02%, $0.019998, to open; closing takes 0.05%. At 100.06 it loses
    // $0.000028; at 100.07 it makes $0.07 less $0.019998 and $0.050035.
    expect(breakevenOf(account)).toBe(10007)
  })

  it('closes a Position whose Stop-loss was moved to Breakeven at $0 net, to the cent', () => {
    const account = createPaperAccount()
    placeMarketOrder(account, tight(), order('buy'))
    // The Market rises past Breakeven, so a Stop-loss there is below the Mid price.
    const risen = bookOf([10020, 2 * BTC, 10011, 2 * BTC], [10021, 2 * BTC])
    const stopLoss = valueAccount(account, risen).positions[0]!.breakeven
    expect(setExits(account, risen, { market: 'BTC-USD', takeProfit: null, stopLoss })).toEqual({
      set: true,
    })
    // It falls back: a Trade at Breakeven fires the Stop-loss, filled at 100.11 on the Book.
    const fallen = bookOf([10011, 2 * BTC], [10012, 2 * BTC])
    const [closed] = applyMarketEvent(account, fallen, tradeAt(10011))
    expect(closed).toMatchObject({ reason: 'stop-loss', price: 10011, pnl: usd(0.009945) })
    expect(account.balance).toBe(usd(10_000 + 0.009945))
  })
})
