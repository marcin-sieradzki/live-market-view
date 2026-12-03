import type { MarketState } from '../market/market-state.ts'
import {
  applyMarketEvent,
  closePosition,
  createPaperAccount,
  estimateTicket,
  placeMarketOrder,
  setExits,
  valueAccount,
  type PaperAccount,
} from '../market/paper-account.ts'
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
}

/**
 * The worker's trading chunk (ADR 0017): the Paper account behind the Session's desk, read from
 * storage on load and written after every change. It loads on the first Order or the first live
 * Frame, so the worker's first load stays small; the budget script caps it with the view's
 * trading chunk.
 */
export async function createPaperDesk({
  storage,
  now = Date.now,
}: PaperDeskOptions): Promise<PaperDesk & { saving(): Promise<void> }> {
  let account: PaperAccount = createPaperAccount()
  let kept = storage
  if (kept) {
    try {
      account = restoreAccount(await kept.load())?.account ?? account
    } catch {
      kept = null
    }
  }

  // One write at a time; changes made while one is in flight are written together after it.
  let dirty = false
  let writing: Promise<void> | null = null
  const write = async (to: AccountStorage) => {
    while (dirty && kept) {
      dirty = false
      try {
        await to.save(saveAccount(account, now()))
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

  return {
    trade(command: Exclude<PaperCommand, { do: 'exits' }>, live: MarketState) {
      const result =
        command.do === 'close'
          ? closePosition(account, live, command.market)
          : placeMarketOrder(account, live, command)
      if (result.filled) changed()
      return result
    },
    exits(exits, live) {
      const set = setExits(account, live, exits)
      if (set.set) changed()
      return set
    },
    apply(event, live) {
      const closed = applyMarketEvent(account, live, event)
      if (closed.length > 0) changed()
      return closed
    },
    estimate: (ticket, live) => estimateTicket(account, live, ticket),
    reset() {
      account = createPaperAccount()
      changed()
    },
    value(live) {
      const value = valueAccount(account, live)
      return kept ? value : { ...value, inMemory: true }
    },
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
