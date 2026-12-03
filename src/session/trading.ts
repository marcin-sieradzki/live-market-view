import { MARKETS, type MarketId, type MarketState } from '../market/market-state.ts'
import {
  applyMarketEvent,
  cancelOrder,
  closePosition,
  createPaperAccount,
  estimateTicket,
  placeLimitOrder,
  placeMarketOrder,
  setExits,
  valueAccount,
  type PaperAccount,
} from '../market/paper-account.ts'
import { catchUp, type CandleHistory, type CaughtUp } from '../market/paper-catch-up.ts'
import type { News } from './frame-update.ts'
import { restoreAccount, saveAccount } from './saved-account.ts'
import type { PaperCommand, PaperDesk } from './session.ts'

/** Where the Paper account is kept between visits: IndexedDB in the browser, a fake in tests. */
export interface AccountStorage {
  /** What was saved last, or undefined when nothing was. */
  load(): Promise<unknown>
  save(record: unknown): Promise<void>
}

export interface PaperDeskOptions {
  /** Null when the browser gives no storage: the account then lives in memory and says so. */
  storage: AccountStorage | null
  now?: () => number
  /**
   * A Market's 1-minute Candles from `from` to `to` (wall times, ms), for catching up the time the
   * tab was closed; left out, nothing is caught up.
   */
  candles?: (
    market: MarketId,
    from: number,
    to: number,
  ) => Promise<CandleHistory & { complete?: boolean }>
}

const MINUTE = 60_000

/** While something is open, the account is saved at least this often, so the save time says when the tab last watched it. */
const HEARTBEAT = 60_000

/**
 * The worker's trading chunk (ADR 0017): the Paper account behind the Session's desk, read from
 * storage on load and written after every change. It loads on the first Order or the first live
 * Frame, so the worker's first load stays small; the budget script caps it with the view's
 * trading chunk.
 */
export async function createPaperDesk({
  storage,
  now = Date.now,
  candles,
}: PaperDeskOptions): Promise<
  PaperDesk & { saving(): Promise<void>; caughtUp: readonly CaughtUp[] }
> {
  let account: PaperAccount = createPaperAccount()
  let savedAt = 0
  /** Wall time of the last write, for the heartbeat. */
  let wroteAt = 0
  /**
   * Set when catch-up did not get every Candle: the time it got to, saved as the save time until
   * a Reset, so the next load catches up from there again.
   */
  let caughtUpTo: number | null = null
  let kept = storage
  if (kept) {
    try {
      const restored = restoreAccount(await kept.load())
      if (restored) ({ account, savedAt } = restored)
      wroteAt = savedAt
    } catch {
      kept = null
    }
  }
  const open = (market: MarketId) =>
    account.positions[market] !== undefined || account.orders.some((o) => o.market === market)

  // One write at a time; changes made while one is in flight are written together after it.
  let dirty = false
  let writing: Promise<void> | null = null
  const write = async (to: AccountStorage) => {
    while (dirty && kept) {
      dirty = false
      try {
        wroteAt = now()
        savedAt = caughtUpTo ?? wroteAt
        await to.save(saveAccount(account, savedAt))
      } catch {
        kept = null
      }
    }
    writing = null
  }
  /** Call after every change to the account. */
  const changed = () => {
    if (!kept) return
    dirty = true
    writing ??= write(kept)
  }

  // The time since the last save, caught up from 1-minute Candles before the account goes live.
  let caughtUp: CaughtUp[] = []
  const incomplete: MarketId[] = []
  const markets = MARKETS.filter(open)
  const to = now()
  if (candles && savedAt > 0 && markets.length > 0) {
    const history: Partial<Record<MarketId, CandleHistory>> = {}
    await Promise.all(
      markets.map(async (market) => {
        const got = await candles(market, savedAt, to)
        history[market] = got
        if (got.complete !== false) return
        // Up to the end of the last Candle it got, or the save when it got none.
        incomplete.push(market)
        const last = got.candles.at(-1)
        const reached = last ? last.start + MINUTE : savedAt
        caughtUpTo = Math.min(caughtUpTo ?? reached, reached)
      }),
    )
    caughtUp = catchUp(account, history, savedAt)
    if (caughtUp.length > 0) changed()
  }
  /**
   * What the account did by itself since the Session last asked, for toasts and announcements:
   * first what was caught up (each with its `at`) and whether catch-up fell short, then what
   * live events did.
   */
  let news: News[] = [...caughtUp]
  if (incomplete.length > 0) news.push({ reason: 'incomplete', markets: incomplete, at: to })

  const run = (command: Exclude<PaperCommand, { do: 'exits' }>, live: MarketState) => {
    switch (command.do) {
      case 'close':
        return closePosition(account, live, command.market, now())
      case 'cancel':
        return cancelOrder(account, live, command.id)
      case 'limit': {
        const { market, side, size, price, leverage, takeProfit, stopLoss } = command
        const order = { market, side, size, price, leverage, takeProfit, stopLoss }
        return placeLimitOrder(account, live, order, now())
      }
      case 'order': {
        const { market, side, size, leverage, takeProfit, stopLoss } = command
        return placeMarketOrder(
          account,
          live,
          {
            market,
            side,
            size,
            leverage,
            takeProfit,
            stopLoss,
          },
          now(),
        )
      }
    }
  }

  return {
    trade(command: Exclude<PaperCommand, { do: 'exits' }>, live: MarketState) {
      const result = run(command, live)
      if (result.filled || result.reason === undefined) changed()
      return result
    },
    exits(exits, live) {
      const set = setExits(account, live, exits)
      if (set.set) changed()
      return set
    },
    apply(event, live) {
      const happened = applyMarketEvent(account, live, event)
      const stale = now() - wroteAt >= HEARTBEAT && MARKETS.some(open)
      if (happened.length > 0 || stale) changed()
      news.push(...happened)
      return happened
    },
    news() {
      const told = news
      news = []
      return told
    },
    estimate: (ticket, live) => estimateTicket(account, live, ticket),
    reset() {
      account = createPaperAccount()
      news = []
      // Nothing is left to catch up on.
      caughtUpTo = null
      changed()
    },
    value(live) {
      const value = valueAccount(account, live)
      return kept ? value : { ...value, inMemory: true }
    },
    /** What the account did while the tab was closed, caught up from Candles on load. */
    caughtUp,
    /** Resolves once every change so far is written (or storage has failed). */
    saving: () => writing ?? Promise.resolve(),
  }
}

const DATABASE = 'live-market-view'
const STORE = 'paper'
const KEY = 'account'

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

/** The browser's IndexedDB, or null when it is missing or blocked (private windows, policies). */
export async function openAccountStorage(): Promise<AccountStorage | null> {
  try {
    if (typeof indexedDB === 'undefined') return null
    const opening = indexedDB.open(DATABASE, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
    const db = await request(opening)
    const store = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE)
    return {
      load: () => request(store('readonly').get(KEY)),
      save: async (record) => {
        await request(store('readwrite').put(record, KEY))
      },
    }
  } catch {
    return null
  }
}
