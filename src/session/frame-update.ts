import {
  earliestEditSince,
  candlesFrom,
  newestStart,
  type CandleSeries,
} from '../market/candle-series.ts'
import {
  INTERVALS,
  marketsIn,
  type Candle,
  type ConnectionState,
  type Interval,
  type Increments,
  type MarketData,
  type MarketId,
  type MarketState,
  type SessionStats,
  type Ticker,
  type Trade,
  depthOf,
  type Depth,
} from '../market/market-state.ts'
import { topLevels, type BookSide } from '../market/book.ts'
import { tradesSince } from '../market/trade-ring.ts'
import type { AccountEvent, AccountValue, TicketEstimate } from '../market/paper-account.ts'

/**
 * Something the Paper account did by itself; `at` (the start of its 1-minute Candle) marks one
 * caught up from the time the tab was closed (ADR 0017).
 */
/** Catch-up did not get every Candle it asked for on these Markets; the next load tries again. */
export interface CatchUpIncomplete {
  reason: 'incomplete'
  markets: MarketId[]
  /** When the account loaded, ms since the epoch: told with what was caught up. */
  at: number
}

/** What the account did by itself: with `at`, while the tab was closed (caught up on load). */
export type News = (AccountEvent & { at?: number }) | CatchUpIncomplete

/** The Paper account as the view gets it: `inMemory` when the browser gives it no storage. */
export type AccountView = AccountValue & { inMemory?: true }

/** The account in a Frame update: `history` only when a trade closed since the last one sent. */
export type AccountUpdate = Omit<AccountView, 'history'> & { history?: AccountView['history'] }

/** Levels per side the Book table shows (ADR 0002). */
export const BOOK_ROWS = 16
/** Rows of the Trades tab: the most Trades one Frame update carries per Market. */
export const TRADE_ROWS = 40
/** Levels per side the depth chart draws (ADR 0010). */
export const DEPTH_LEVELS = 60

/** The side panel's tabs. */
export const PANELS = ['book', 'trades', 'depth'] as const
export type Panel = (typeof PANELS)[number]

/**
 * What the view shows, named in each pull so the update carries Trades and depth only while a tab
 * draws them (ADR 0010).
 */
export interface Wanted {
  market: MarketId
  panel: Panel
}

/** One row of one side of the Book table, 0 nearest the Spread; size 0 means an empty row. */
export interface BookRow {
  row: number
  price: number
  size: number
}

/** The rows of the Book table that changed since the last Frame update. */
export interface BookChange {
  bids: BookRow[]
  asks: BookRow[]
}

export interface MarketChange {
  /**
   * The Market is new to this state, or joined it again after it was removed: the view drops what
   * it kept of it before applying this change, which carries it from scratch.
   */
  fresh?: true
  increments?: Increments
  lastPrice?: number
  /** Sent whenever a Trade changed them. */
  stats?: SessionStats
  book?: BookChange
  /** The Book's Stale flag, when it changed (ADR 0007). */
  stale?: boolean
  /**
   * Only while the Trades tab is open, for both Markets: the Trades since the last Frame update,
   * oldest first, at most the newest `TRADE_ROWS`.
   */
  trades?: Trade[]
  /** Only while the Depth tab is open, for its Market, when it changed. */
  depth?: Depth
  /** Per Interval that changed: the Candles appended since the last Frame plus the forming one. */
  candles?: Partial<Record<Interval, Candle[]>>
}

/** What the worker received since the last Frame update, for the status bar. */
export interface FrameStats {
  /** Feed messages, as they came off the socket or the fixture. */
  messages: number
  /** Market events parsed from them. */
  events: number
}

/** Which market state the view is shown, and where the Recording and the Playhead are (ADR 0013). */
export interface SessionClock {
  source: 'live' | 'replay'
  /** The name of the Recording file Replay plays; absent for this Session's own Recording. */
  file?: string
  /** False only while Replay is paused. */
  playing: boolean
  /** Replay's speed: 1, 5 or 20. */
  speed: number
  /** Receive times the Recording covers, ms since the epoch; at most 5 minutes apart (ADR 0005). */
  start: number
  end: number
  /** The moment shown: `end` while live. */
  playhead: number
  /** In Replay, the Markets the Recording holds at the Playhead; the others' tabs are disabled. */
  markets?: MarketId[]
  /** The Markets a loaded file holds, shown as the tabs until Back to live (ADR 0018). */
  recorded?: MarketId[]
}

/** A Market's ticker figures as the view gets them, with the increments to read its prices. */
export type TickerView = Ticker & { increments: Increments | null }

/** Ticker figures reach the view at most this often, like other values ui-sdk shows (ADR 0015). */
export const TICKER_EVERY_MS = 250

/** What changed since the last Frame update; the worker sends this and nothing else (ADR 0010). */
export interface FrameUpdate {
  /** Live ticker figures of the Markets whose figures changed, at most 4 times a second. */
  tickers?: Partial<Record<MarketId, TickerView>>
  /** The Markets whose Book and Trades stream live, when they changed (ADR 0018). */
  streamed?: MarketId[]
  connection?: ConnectionState
  /** Gaps in the Feed since the last Frame update, when there were any. */
  gaps?: number
  markets: Partial<Record<MarketId, MarketChange>>
  /** Absent when nothing was received since the last Frame update. */
  stats?: FrameStats
  /** Present when it changed since the last Frame update. */
  clock?: SessionClock
  /** The Paper account valued at the Mid price, when any of it changed (ADR 0017). */
  account?: AccountUpdate
  /**
   * What the ticket's typed Order would get on the live Book, when it changed (ADR 0017); null
   * once the ticket asks for no estimate.
   */
  estimate?: TicketEstimate | null
  /**
   * What the Paper account did by itself since the last Frame update (Fills of resting Orders,
   * Take-profits, Stop-losses, Liquidations), each sent once, for toasts and announcements; the
   * first carries what was caught up on load.
   */
  news?: News[]
  /**
   * The view must drop all it kept (Candles, Book rows, last price) before applying this update:
   * the source changed or Replay seeked, and this update starts the new state from scratch.
   */
  reset?: true
}

interface Sent {
  /** The Market's data these were sent from; another one means the Market joined again. */
  data: MarketData
  increments: Increments | null
  lastPrice: number | null
  stale: boolean
  stats: SessionStats
  tradesSeen: number
  /** The depth last sent; null when the view must be sent it whole again. */
  depth: Depth | null
  /** Flat `[price, size, …]` of the rows last sent, per side. */
  bids: number[]
  asks: number[]
}

function sameStats(a: SessionStats, b: SessionStats): boolean {
  return a.open === b.open && a.high === b.high && a.low === b.low && a.volume === b.volume
}

function sameNumbers(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

const BOOK_TAB: Wanted = { market: 'BTC-USD', panel: 'book' }

function emptyRows(): number[] {
  return new Array<number>(BOOK_ROWS * 2).fill(0)
}

/** The rows of a side that differ from those last sent; updates `shown` to match. */
function changedRows(side: BookSide, shown: number[]): BookRow[] {
  const top = topLevels(side, BOOK_ROWS)
  const out: BookRow[] = []
  for (let row = 0; row < BOOK_ROWS; row += 1) {
    const price = top[row]?.price ?? 0
    const size = top[row]?.size ?? 0
    if (shown[row * 2] === price && shown[row * 2 + 1] === size) continue
    shown[row * 2] = price
    shown[row * 2 + 1] = size
    out.push({ row, price, size })
  }
  return out
}

/** How far one Candle series has been sent: never resent whole (ADR 0010). */
interface CandlesSent {
  revision: number
  edits: number
  /** Start of the newest Candle sent; it may have been forming, so it is sent again. */
  newest: number
}

function candleChange(series: CandleSeries, sent: CandlesSent): Candle[] | null {
  if (series.revision === sent.revision) return null
  const from = Math.min(sent.newest, earliestEditSince(series, sent.edits))
  sent.revision = series.revision
  sent.edits = series.edits
  sent.newest = newestStart(series)
  return candlesFrom(series, from)
}

function sameAccount(a: AccountView, b: AccountView | null): boolean {
  if (!b || a.balance !== b.balance || a.equity !== b.equity || a.unrealised !== b.unrealised)
    return false
  if (a.inMemory !== b.inMemory || a.history !== b.history) return false
  for (const key in a.stats) {
    const k = key as keyof AccountView['stats']
    if (a.stats[k] !== b.stats[k]) return false
  }
  if (a.positions.length !== b.positions.length || a.orders.length !== b.orders.length) return false
  const sameOrders = a.orders.every((o, i) => {
    const q = b.orders[i]!
    return o.id === q.id && o.size === q.size && o.price === q.price && o.mid === q.mid
  })
  if (!sameOrders) return false
  return a.positions.every((p, i) => {
    const q = b.positions[i]!
    return (
      p.market === q.market &&
      p.side === q.side &&
      p.size === q.size &&
      p.leverage === q.leverage &&
      p.entry === q.entry &&
      p.mid === q.mid &&
      p.margin === q.margin &&
      p.cost === q.cost &&
      p.fees === q.fees &&
      p.unrealised === q.unrealised &&
      p.liquidation === q.liquidation &&
      p.takeProfit === q.takeProfit &&
      p.stopLoss === q.stopLoss &&
      p.atTakeProfit === q.atTakeProfit &&
      p.atStopLoss === q.atStopLoss &&
      p.breakeven === q.breakeven &&
      p.paused === q.paused
    )
  })
}

export function createFrameUpdater() {
  let account: AccountView | null = null
  let connection: ConnectionState = 'offline'
  let gaps = 0
  const sent: Partial<Record<MarketId, Sent>> = {}
  const candlesSent: Partial<Record<MarketId, Record<Interval, CandlesSent>>> = {}
  /** What has been sent of a Market, from nothing when it is new to `state` or joined it again. */
  const sentFor = (market: MarketId, data: MarketData) => {
    const before = sent[market]
    if (before?.data === data) return { last: before, candles: candlesSent[market]!, fresh: false }
    const last: Sent = {
      data,
      increments: null,
      lastPrice: null,
      stale: false,
      stats: { open: null, high: null, low: null, volume: 0 },
      tradesSeen: 0,
      depth: null,
      bids: emptyRows(),
      asks: emptyRows(),
    }
    const candles = {} as Record<Interval, CandlesSent>
    for (const interval of INTERVALS) {
      candles[interval] = { revision: 0, edits: 0, newest: -Infinity }
    }
    sent[market] = last
    candlesSent[market] = candles
    // A Market seen before was removed and joined again: the view drops what it kept of it.
    return { last, candles, fresh: before !== undefined }
  }

  let tickersAt = -Infinity
  const tickersSent: Partial<Record<MarketId, Ticker>> = {}
  let streamedSent: MarketId[] | null = null

  return {
    /**
     * What of the live state shows whatever the view shows, Replay included: the ticker figures
     * that changed, at most every `TICKER_EVERY_MS`, and the streamed Markets when they changed.
     */
    live(live: MarketState, now: number): Pick<FrameUpdate, 'tickers' | 'streamed'> {
      const out: Pick<FrameUpdate, 'tickers' | 'streamed'> = {}
      if (live.streamed !== streamedSent) {
        streamedSent = live.streamed
        out.streamed = live.streamed
      }
      if (now - tickersAt < TICKER_EVERY_MS) return out
      for (const [market, ticker] of Object.entries(live.tickers) as [MarketId, Ticker][]) {
        if (tickersSent[market] === ticker) continue
        tickersSent[market] = ticker
        ;(out.tickers ??= {})[market] = { ...ticker, increments: live.increments[market] ?? null }
      }
      if (out.tickers) tickersAt = now
      return out
    },

    /** The change since the previous call, or null when there is none. */
    take(
      state: MarketState,
      received?: FrameStats,
      wanted: Wanted = BOOK_TAB,
      paper?: AccountView,
    ): FrameUpdate | null {
      const update: FrameUpdate = { markets: {} }
      let changed = false
      if (paper && !sameAccount(paper, account)) {
        update.account =
          paper.history === account?.history ? { ...paper, history: undefined } : paper
        account = paper
        changed = true
      }
      if (received && (received.messages > 0 || received.events > 0)) {
        update.stats = { messages: received.messages, events: received.events }
        changed = true
      }
      if (state.connection !== connection) {
        connection = state.connection
        update.connection = connection
        changed = true
      }
      if (state.gaps !== gaps) {
        update.gaps = state.gaps - gaps
        gaps = state.gaps
        changed = true
      }
      for (const market of marketsIn(state)) {
        const data = state.markets[market]!
        const { last, candles: candlesOf, fresh } = sentFor(market, data)
        const change: MarketChange = {}
        let marketChanged = fresh
        if (fresh) change.fresh = true
        if (wanted.panel === 'trades') {
          const from = Math.max(last.tradesSeen, data.trades.total - TRADE_ROWS)
          const trades = tradesSince(data.trades, from)
          last.tradesSeen = data.trades.total
          if (trades.length > 0) {
            change.trades = trades
            marketChanged = true
          }
        }
        if (!sameStats(data.stats, last.stats)) {
          last.stats = { ...data.stats }
          change.stats = last.stats
          marketChanged = true
        }
        if (wanted.panel === 'depth' && wanted.market === market) {
          const depth = depthOf(state, market, DEPTH_LEVELS)
          const before = last.depth
          if (
            !before ||
            !sameNumbers(before.bids, depth.bids) ||
            !sameNumbers(before.asks, depth.asks)
          ) {
            last.depth = depth
            change.depth = depth
            marketChanged = true
          }
        } else {
          last.depth = null
        }
        if (data.increments !== last.increments && data.increments) {
          change.increments = data.increments
          marketChanged = true
        }
        if (data.lastPrice !== last.lastPrice && data.lastPrice !== null) {
          change.lastPrice = data.lastPrice
          marketChanged = true
        }
        if (data.book.stale !== last.stale) {
          change.stale = data.book.stale
          marketChanged = true
        }
        const bids = changedRows(data.book.bids, last.bids)
        const asks = changedRows(data.book.asks, last.asks)
        if (bids.length > 0 || asks.length > 0) {
          change.book = { bids, asks }
          marketChanged = true
        }
        for (const interval of INTERVALS) {
          const candles = candleChange(data.candles[interval], candlesOf[interval])
          if (!candles) continue
          change.candles ??= {}
          change.candles[interval] = candles
          marketChanged = true
        }
        if (!marketChanged) continue
        last.increments = data.increments
        last.lastPrice = data.lastPrice
        last.stale = data.book.stale
        update.markets[market] = change
        changed = true
      }
      return changed ? update : null
    },
  }
}
