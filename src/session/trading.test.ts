import { describe, expect, it } from 'vitest'
import {
  applyEvent,
  createMarketState,
  type MarketEvent,
  type MarketState,
} from '../market/market-state.ts'
import type { MarketId } from '../market/market-state.ts'
import { createPaperDesk, type AccountStorage } from './trading.ts'

/** Money is in millionths of a dollar. */
const usd = (dollars: number) => Math.round(dollars * 1_000_000)
const BTC = 100_000_000

/** Bid 99.99 and ask 100.00 on BTC-USD, ten BTC each side. */
function liveBook(): MarketState {
  const state = createMarketState()
  applyEvent(state, {
    kind: 'increments',
    receivedAt: 0,
    market: 'BTC-USD',
    increments: { price: '0.01', size: '0.00000001' },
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

/** IndexedDB's stand-in: keeps a copy, as structured clone would, so later changes can't leak in. */
function memoryStorage(saved?: unknown): AccountStorage & { saved: unknown; writes: number } {
  const store = {
    saved: saved === undefined ? undefined : structuredClone(saved),
    writes: 0,
    load: () => Promise.resolve(structuredClone(store.saved)),
    save: (record: unknown) => {
      store.saved = structuredClone(record)
      store.writes += 1
      return Promise.resolve()
    },
  }
  return store
}

const buy = (dollars: number) =>
  ({ do: 'order', market: 'BTC-USD', side: 'buy', size: { usd: usd(dollars) } }) as const

describe('the Paper account kept across reloads (ADR 0017)', () => {
  it('starts at $10,000 when nothing was saved', async () => {
    const desk = await createPaperDesk({ storage: memoryStorage() })
    const value = desk.value(liveBook())
    expect(value.balance).toBe(usd(10_000))
    expect(value.positions).toEqual([])
    expect(value.inMemory).toBeUndefined()
  })

  it('saves after an Order fills, and a reload comes back to the same account', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const first = await createPaperDesk({ storage, now: () => 1_000 })
    expect(first.trade(buy(1_000), live).filled).toBe(true)
    await first.saving()

    const reloaded = await createPaperDesk({ storage })
    const value = reloaded.value(live)
    // $1,000 at 100.00 is 10 BTC; the balance is $10,000 less $1,000 of margin at 1x and a 50¢ fee.
    expect(value.balance).toBe(usd(8_999.5))
    expect(value.positions).toEqual([
      expect.objectContaining({ market: 'BTC-USD', side: 'long', size: 10 * BTC, entry: 10000 }),
    ])
    expect(storage.saved).toMatchObject({ version: 1, savedAt: 1_000 })
  })

  it('does not write when an Order is refused', async () => {
    const storage = memoryStorage()
    const desk = await createPaperDesk({ storage })
    expect(desk.trade(buy(5), liveBook()).filled).toBe(false)
    await desk.saving()
    expect(storage.writes).toBe(0)
  })

  it('Reset goes back to $10,000 with nothing open, and stays reset after a reload', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const desk = await createPaperDesk({ storage })
    desk.trade(buy(1_000), live)
    desk.reset()
    expect(desk.value(live)).toMatchObject({ balance: usd(10_000), positions: [] })
    await desk.saving()

    const reloaded = await createPaperDesk({ storage })
    expect(reloaded.value(live)).toMatchObject({ balance: usd(10_000), positions: [] })
  })

  it('keeps only the latest account when Orders come faster than writes finish', async () => {
    let release: () => void = () => {}
    const storage = memoryStorage()
    const slow: AccountStorage = {
      load: storage.load,
      save: (record) =>
        new Promise((resolve) => {
          release = () => void storage.save(record).then(resolve)
        }),
    }
    const live = liveBook()
    const desk = await createPaperDesk({ storage: slow })
    desk.trade(buy(100), live)
    desk.trade(buy(100), live)
    desk.trade(buy(100), live)
    const turn = () => new Promise((resolve) => setTimeout(resolve))
    release()
    await turn()
    release()
    await desk.saving()
    // One write for the first Order, then one for the two that came while it was in flight.
    expect(storage.writes).toBe(2)
    const reloaded = await createPaperDesk({ storage })
    expect(reloaded.value(live).positions[0]?.size).toBe(3 * BTC)
  })

  it('runs in memory, and says so, without storage', async () => {
    const desk = await createPaperDesk({ storage: null })
    const live = liveBook()
    expect(desk.trade(buy(1_000), live).filled).toBe(true)
    await desk.saving()
    expect(desk.value(live)).toMatchObject({ inMemory: true, balance: usd(8_999.5) })
  })

  it('runs in memory when storage cannot be read', async () => {
    const desk = await createPaperDesk({
      storage: { load: () => Promise.reject(new Error('blocked')), save: () => Promise.resolve() },
    })
    expect(desk.value(liveBook())).toMatchObject({ inMemory: true, balance: usd(10_000) })
  })

  it('carries on in memory when a write fails, keeping the account it has', async () => {
    const storage = memoryStorage()
    const desk = await createPaperDesk({
      storage: { load: storage.load, save: () => Promise.reject(new Error('quota')) },
    })
    const live = liveBook()
    desk.trade(buy(1_000), live)
    await desk.saving()
    expect(desk.value(live)).toMatchObject({ inMemory: true, balance: usd(8_999.5) })
  })
})

describe('the saved format', () => {
  const position = { side: 'long', size: BTC, cost: usd(100), margin: usd(100), leverage: 1 }
  const order = {
    id: 1,
    market: 'BTC-USD',
    side: 'buy',
    size: BTC,
    price: 9900,
    placedAt: 5,
    reserved: usd(99.0198),
  }

  it('reads a saved account with fields this version does not know, and keeps them', async () => {
    const storage = memoryStorage({
      version: 1,
      savedAt: 5,
      account: {
        balance: usd(9_000),
        positions: { 'BTC-USD': { ...position, takeProfit: 12000 } },
        orders: [{ ...order, note: 'from a later release' }],
        nextOrderId: 2,
      },
      extra: 'from a later release',
    })
    const desk = await createPaperDesk({ storage })
    const live = liveBook()
    expect(desk.value(live)).toMatchObject({ balance: usd(9_000), positions: [{ size: BTC }] })
    desk.trade(buy(100), live)
    await desk.saving()
    expect(storage.saved).toMatchObject({
      version: 1,
      account: {
        positions: { 'BTC-USD': { takeProfit: 12000 } },
        orders: [{ id: 1, note: 'from a later release' }],
      },
    })
  })

  it('fills in what an older save lacks from a fresh account', async () => {
    const desk = await createPaperDesk({
      storage: memoryStorage({ version: 1, savedAt: 5, account: {} }),
    })
    expect(desk.value(liveBook())).toMatchObject({ balance: usd(10_000), positions: [] })
  })

  it.each([
    ['nothing usable', 'garbage'],
    ['another version', { version: 2, savedAt: 5, account: { balance: usd(1) } }],
    ['a balance that is not whole money', { version: 1, savedAt: 5, account: { balance: 1.5 } }],
    [
      'a broken Position',
      { version: 1, savedAt: 5, account: { balance: 1, positions: { 'BTC-USD': { side: 'up' } } } },
    ],
    [
      'a broken resting Order',
      { version: 1, savedAt: 5, account: { balance: 1, orders: [{ ...order, price: -1 }] } },
    ],
    [
      'an Order id the next one would repeat',
      { version: 1, savedAt: 5, account: { balance: 1, orders: [order], nextOrderId: 1 } },
    ],
  ])('starts again at $10,000 from %s', async (_, saved) => {
    const desk = await createPaperDesk({ storage: memoryStorage(saved) })
    expect(desk.value(liveBook())).toMatchObject({ balance: usd(10_000), positions: [] })
    expect(desk.value(liveBook()).inMemory).toBeUndefined()
  })
})

describe('a Liquidation kept across reloads', () => {
  it('saves the account a Liquidation changed, and nothing for Book changes that change nothing', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const desk = await createPaperDesk({ storage })
    desk.trade({ ...buy(100), leverage: 10 }, live)
    await desk.saving()
    const writes = storage.writes
    const book = (seq: number, bid: number) => {
      const event: MarketEvent = {
        kind: 'book',
        seq,
        receivedAt: 0,
        market: 'BTC-USD',
        snapshot: true,
        bids: [bid, 10 * BTC],
        asks: [bid + 1, 10 * BTC],
      }
      applyEvent(live, event)
      return desk.apply(event, live)
    }
    expect(book(2, 9500)).toEqual([])
    await desk.saving()
    expect(storage.writes).toBe(writes)
    // 1 BTC from 100.00 at 10x is liquidated below a Mid price of 90.4523.
    expect(book(3, 9000)).toHaveLength(1)
    await desk.saving()
    const reloaded = await createPaperDesk({ storage })
    expect(reloaded.value(live).positions).toEqual([])
  })
})

describe('Take-profit and Stop-loss kept across reloads', () => {
  it('saves exits set on a Position, and a close by its Stop-loss', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const desk = await createPaperDesk({ storage })
    desk.trade(buy(100), live)
    expect(desk.exits({ market: 'BTC-USD', takeProfit: 11000, stopLoss: 9500 }, live)).toEqual({
      set: true,
    })
    await desk.saving()
    const reloaded = await createPaperDesk({ storage })
    expect(reloaded.value(live).positions[0]).toMatchObject({ takeProfit: 11000, stopLoss: 9500 })

    const writes = storage.writes
    reloaded.apply({ ...trade, price: 9600 }, live)
    await reloaded.saving()
    expect(storage.writes).toBe(writes)
    reloaded.apply({ ...trade, price: 9500 }, live)
    await reloaded.saving()
    expect(storage.writes).toBe(writes + 1)
    expect((await createPaperDesk({ storage })).value(live).positions).toEqual([])
  })

  it('restores a Position saved before exits existed, with none', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const desk = await createPaperDesk({ storage })
    desk.trade(buy(100), live)
    await desk.saving()
    const saved = storage.saved as { account: { positions: Record<string, object> } }
    const position = saved.account.positions['BTC-USD'] as Record<string, unknown>
    delete position.takeProfit
    delete position.stopLoss
    const reloaded = await createPaperDesk({ storage })
    expect(reloaded.value(live).positions[0]).toMatchObject({ takeProfit: null, stopLoss: null })
    reloaded.apply({ ...trade, price: 1 }, live)
    expect(reloaded.value(live).positions).toHaveLength(1)
  })
})

const trade = {
  kind: 'trade',
  seq: 2,
  receivedAt: 0,
  market: 'BTC-USD',
  tradeId: 1,
  price: 10000,
  size: 1,
  side: 'buy',
  time: 0,
} as const

describe('History and Stats kept across reloads', () => {
  it('saves closed trades and the Stats, and Reset clears them', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const desk = await createPaperDesk({ storage, now: () => 42 })
    desk.trade(buy(100), live)
    desk.trade({ do: 'close', market: 'BTC-USD' }, live)
    await desk.saving()
    const reloaded = await createPaperDesk({ storage })
    const value = reloaded.value(live)
    expect(value.history).toMatchObject([{ reason: 'manual', market: 'BTC-USD', at: 42 }])
    expect(value.stats).toMatchObject({ trades: 1, wins: 0 })
    reloaded.reset()
    expect(reloaded.value(live)).toMatchObject({ history: [], stats: { trades: 0 } })
  })

  it('gives a save from before the History an empty one, and drops trades it cannot read', async () => {
    const position = { side: 'long', size: BTC, cost: usd(100), margin: usd(100), leverage: 1 }
    const old = await createPaperDesk({
      storage: memoryStorage({
        version: 1,
        savedAt: 5,
        account: { balance: usd(9_900), positions: { 'BTC-USD': position } },
      }),
    })
    expect(old.value(liveBook())).toMatchObject({
      history: [],
      stats: { trades: 0, peak: usd(10_000) },
    })

    const trade = {
      reason: 'stop-loss',
      market: 'ETH-USD',
      side: 'short',
      size: 5,
      entry: 100,
      exit: 110,
      fees: 3,
      pnl: -53,
      at: 9,
    }
    const kept = await createPaperDesk({
      storage: memoryStorage({
        version: 1,
        savedAt: 5,
        account: {
          balance: usd(9_900),
          positions: {},
          history: [trade, { ...trade, reason: 'luck' }, { ...trade, pnl: 0.5 }, 'junk'],
          stats: { trades: 4, wins: 'many' },
        },
      }),
    })
    expect(kept.value(liveBook())).toMatchObject({
      history: [trade],
      stats: { trades: 4, wins: 0, best: null, maxDrawdown: 0 },
    })
  })
})

describe('limit Orders kept across reloads (ADR 0017)', () => {
  it('saves a resting Order, its cancel and a Trade-through Fill', async () => {
    const storage = memoryStorage()
    const live = liveBook()
    const desk = await createPaperDesk({ storage, now: () => 7_000 })
    const limit = {
      do: 'limit',
      market: 'BTC-USD',
      side: 'buy',
      price: 9900,
      size: { usd: usd(99) },
    } as const
    expect(desk.trade(limit, live)).toMatchObject({ resting: { id: 1, placedAt: 7_000 } })
    await desk.saving()
    const reloaded = await createPaperDesk({ storage })
    expect(reloaded.value(live).orders).toMatchObject([{ id: 1, price: 9900 }])

    expect(reloaded.trade({ do: 'cancel', id: 1 }, live)).toMatchObject({ cancelled: { id: 1 } })
    await reloaded.saving()
    expect(storage.saved).toMatchObject({ account: { orders: [], balance: usd(10_000) } })

    reloaded.trade(limit, live)
    const writes = storage.writes
    const through = { ...trade, price: 9899 }
    applyEvent(live, through)
    reloaded.apply(through, live)
    await reloaded.saving()
    expect(storage.writes).toBeGreaterThan(writes)
    expect(storage.saved).toMatchObject({ account: { orders: [], nextOrderId: 3 } })
  })
})

describe('catching up the time the tab was closed (ADR 0017)', () => {
  const MINUTE = 60_000
  const SAVED = Date.UTC(2026, 11, 3, 6)
  const increments = { price: '0.01', size: '0.00000001' }
  /** A long of one BTC bought at 100.00 with a Stop-loss at 95.00, saved at SAVED. */
  const saved = {
    version: 1,
    savedAt: SAVED,
    account: {
      balance: usd(9_899.95),
      positions: {
        'BTC-USD': {
          side: 'long',
          size: BTC,
          cost: usd(100),
          margin: usd(100),
          leverage: 1,
          takeProfit: null,
          stopLoss: 9500,
        },
      },
      orders: [],
      nextOrderId: 1,
    },
  }
  /** Candles where every BTC-USD minute after the save traded between `low` and 100.00 (ticks). */
  function exchange(low: number) {
    const asked: [string, number, number][] = []
    const candles = async (market: MarketId, from: number, to: number) => {
      asked.push([market, from, to])
      const start = from + MINUTE
      return {
        increments,
        candles: [{ start, open: 10000, high: 10000, low, close: 9900, volume: 1 }],
      }
    }
    return { asked, candles }
  }

  it('fills a Stop-loss a Candle crossed while the tab was closed, and saves the result', async () => {
    const storage = memoryStorage(saved)
    const { asked, candles } = exchange(9400)
    const desk = await createPaperDesk({ storage, now: () => SAVED + 10 * MINUTE, candles })
    expect(asked).toEqual([['BTC-USD', SAVED, SAVED + 10 * MINUTE]])
    expect(desk.caughtUp).toMatchObject([
      { reason: 'stop-loss', market: 'BTC-USD', price: 9500, at: SAVED + MINUTE },
    ])
    expect(desk.value(liveBook()).positions).toEqual([])
    await desk.saving()
    expect(storage.saved).toMatchObject({
      savedAt: SAVED + 10 * MINUTE,
      account: { positions: {} },
    })
  })

  it('tells what was caught up once, as news marked with its Candle, before any live news', async () => {
    const { candles } = exchange(9400)
    const desk = await createPaperDesk({
      storage: memoryStorage(saved),
      now: () => SAVED + 10 * MINUTE,
      candles,
    })
    expect(desk.news()).toMatchObject([{ reason: 'stop-loss', at: SAVED + MINUTE }])
    expect(desk.news()).toEqual([])
  })

  it('keeps the Position when no Candle reached its prices', async () => {
    const { candles } = exchange(9600)
    const desk = await createPaperDesk({
      storage: memoryStorage(saved),
      now: () => SAVED + 10 * MINUTE,
      candles,
    })
    expect(desk.caughtUp).toEqual([])
    expect(desk.value(liveBook()).positions).toMatchObject([{ size: BTC, stopLoss: 9500 }])
  })

  it('keeps the save time at the last Candle it got when the Exchange did not give them all, and says so once', async () => {
    const storage = memoryStorage(saved)
    let clock = SAVED + 10 * MINUTE
    const candles = async () => ({
      increments,
      candles: [
        { start: SAVED + MINUTE, open: 10000, high: 10000, low: 9600, close: 9900, volume: 1 },
      ],
      complete: false,
    })
    const desk = await createPaperDesk({ storage, now: () => clock, candles })
    expect(desk.news()).toEqual([
      { reason: 'incomplete', markets: ['BTC-USD'], at: SAVED + 10 * MINUTE },
    ])
    expect(desk.news()).toEqual([])
    // Live saves, the heartbeat among them, keep the time catch-up got to: the next load
    // fetches the rest again.
    clock += 2 * MINUTE
    desk.apply({ ...trade, price: 9990 }, liveBook())
    await desk.saving()
    expect(storage.writes).toBeGreaterThan(0)
    expect(storage.saved).toMatchObject({ savedAt: SAVED + 2 * MINUTE })
  })

  it('catches up every Held Market: a Position in one, a resting Order in another (ADR 0018)', async () => {
    const { asked, candles } = exchange(9400)
    const order = {
      id: 1,
      market: 'ADA-USD',
      side: 'buy',
      size: 1000,
      price: 50,
      leverage: 1,
      reserved: usd(0.5),
      placedAt: SAVED - MINUTE,
      takeProfit: null,
      stopLoss: null,
    }
    const sol = { ...saved.account.positions['BTC-USD'], stopLoss: 9000 }
    const desk = await createPaperDesk({
      storage: memoryStorage({
        ...saved,
        account: {
          ...saved.account,
          positions: { ...saved.account.positions, 'SOL-USD': sol },
          orders: [order],
          nextOrderId: 2,
        },
      }),
      now: () => SAVED + 10 * MINUTE,
      candles,
    })
    expect(asked.map(([market]) => market).sort()).toEqual(['ADA-USD', 'BTC-USD', 'SOL-USD'])
    expect(desk.caughtUp).toMatchObject([{ reason: 'stop-loss', market: 'BTC-USD' }])
  })

  it('asks for no Candles when nothing is open', async () => {
    const { asked, candles } = exchange(9400)
    await createPaperDesk({
      storage: memoryStorage({ ...saved, account: { balance: usd(10_000) } }),
      candles,
    })
    expect(asked).toEqual([])
  })

  it('saves at least once a minute while live events arrive and something is open', async () => {
    const storage = memoryStorage(saved)
    let clock = SAVED + MINUTE
    const desk = await createPaperDesk({ storage, now: () => clock })
    const live = liveBook()
    const quiet = { ...trade, price: 9990 }
    desk.apply(quiet, live)
    await desk.saving()
    const writes = storage.writes
    clock += 30_000
    desk.apply(quiet, live)
    await desk.saving()
    expect(storage.writes).toBe(writes)
    clock += 30_000
    desk.apply(quiet, live)
    await desk.saving()
    expect(storage.writes).toBe(writes + 1)
    expect(storage.saved).toMatchObject({ savedAt: clock })
  })
})
