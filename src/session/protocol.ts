import type { FrameUpdate, Wanted } from './frame-update.ts'
import type { Increments, MarketEvent, MarketId } from '../market/market-state.ts'
import type { PaperCommand, PaperResult, ReplayCommand } from './session.ts'
import type { Ticket } from '../market/paper-account.ts'
import type { StressSettings } from './stress.ts'

export { baseOf, INTERVAL_MS, INTERVALS, MARKETS } from '../market/market-state.ts'
export type {
  Candle,
  ConnectionState,
  Depth,
  SessionStats,
  Increments,
  Interval,
  MarketId,
  Trade,
} from '../market/market-state.ts'
export { changeTabs, firstVisit, MAX_TABS, streamedMarkets } from '../market/open-markets.ts'
export type { OpenMarkets, TabAction } from '../market/open-markets.ts'
export { BOOK_ROWS, DEPTH_LEVELS, PANELS, TICKER_EVERY_MS, TRADE_ROWS } from './frame-update.ts'
export type {
  AccountUpdate,
  AccountView,
  BookChange,
  BookRow,
  FrameStats,
  FrameUpdate,
  MarketChange,
  News,
  Panel,
  SessionClock,
  TickerView,
  Wanted,
} from './frame-update.ts'
export { REPLAY_SPEEDS } from './session.ts'
export type { PaperCommand, PaperResult } from './session.ts'
export { HISTORY_LENGTH, MAX_LEVERAGE, MAX_ORDERS, MIN_ORDER } from '../market/paper-account.ts'
export type {
  AccountEvent,
  AccountValue,
  Closed,
  ClosedTrade,
  Estimate,
  ExitsResult,
  FilledResult,
  LimitFill,
  OrderResult,
  OrderSide,
  OrderValue,
  PositionValue,
  Ticket,
  TicketEstimate,
} from '../market/paper-account.ts'
export {
  badExits,
  percentOf,
  pnlClosedAt,
  priceForPercent,
  priceForPnl,
  stopLossBeyond,
} from '../market/exit-math.ts'
export type { Held } from '../market/exit-math.ts'
export { RECORDING_FILE_EXTENSION } from './recording-file.ts'
export type { ReplayCommand, ReplaySpeed } from './session.ts'
export { STRESS_AFTER, STRESS_LOADS, stressSettingsFrom } from './stress.ts'
export type { StressLoadRate, StressSettings } from './stress.ts'

/**
 * `fixture` plays a recorded file instead of the socket (`?feed=fixture`); `stress` plays a
 * Recording at a fixed load, for measuring (`?stress=1`, ADR 0008).
 */
export type FeedChoice = 'live' | 'fixture' | 'stress'

/** Breaks the fixture Feed once, seconds into it (`?gap=20&silence=30`), to show Stale (ADR 0007). */
export interface FixtureFaults {
  gapAt?: number
  silenceAt?: number
}

/** How a test makes the worker fail: an uncaught error, or a hang that answers no more pulls. */
export type WorkerCrash = 'throw' | 'hang'

export type ToWorker =
  | {
      type: 'start'
      feed: FeedChoice
      /** The main thread restarted a dead worker: the Books are Stale until rebuilt. */
      restarted?: boolean
      faults?: FixtureFaults
      /** Stress mode's Recording file, a URL on this site (`?recording=`); else the fixture minute. */
      recording?: string
      /** The open Market tabs: their Book and Trades stream, with the Held Markets' (ADR 0018). */
      tabs: MarketId[]
    }
  /** The open Market tabs changed. */
  | { type: 'tabs'; tabs: MarketId[] }
  /** The Market picker opened for the first time: fetch each Market's last hour (ADR 0018). */
  | { type: 'sparklines' }
  /** Each pull names the Market and tab the view shows, so the update carries only what they draw. */
  | { type: 'pull'; wanted: Wanted }
  /** Honoured with the fixture Feed only, so Playwright can check worker recovery. */
  | { type: 'crash'; how: WorkerCrash }
  /** An Order or a close on the Paper account (ADR 0017); answered with `paper` and its `id`. */
  | { type: 'paper'; id: number; command: PaperCommand }
  /** The ticket's inputs, or null to stop; each Frame update then carries their estimate. */
  | { type: 'paper-ticket'; ticket: Ticket | null }
  /** Reset the Paper account to $10,000; the next Frame update shows it. */
  | { type: 'paper-reset' }
  /** A transport bar control (ADR 0005). */
  | { type: 'replay'; command: ReplayCommand }
  /** Asks for the Recording as a file (ADR 0005); answered with `recording`. */
  | { type: 'export' }
  /**
   * Replays a Recording file, given as its bytes or a URL to fetch (`?recording=/run.lmvr`, for
   * Stress mode, ADR 0008); answered with `loaded`.
   */
  | { type: 'load'; name: string; bytes: ArrayBuffer }
  | { type: 'load'; name: string; url: string }
  /** Stress mode's load and switches changed (ADR 0008). */
  | { type: 'stress'; settings: StressSettings }
  /** Painting per message: the Market and tab to push updates for, as a pull would name them. */
  | { type: 'wanted'; wanted: Wanted }
  /** Parsing on the main thread: its adapter opens a connection to the Stress Feed, or closes it. */
  | { type: 'stress-connect' }
  | { type: 'stress-disconnect' }
  /**
   * Parsing on the main thread: market events its adapter emitted, `fromMessage` when they were
   * read from one Feed message rather than said by the adapter itself (Connection state, Stale).
   */
  | { type: 'events'; events: MarketEvent[]; fromMessage: boolean }

export type FromWorker =
  /**
   * The answer to every pull: null when nothing changed since the last one (ADR 0010). `pushed`
   * marks an update sent after a Feed message without a pull, when Stress mode paints per message.
   */
  | { type: 'update'; update: FrameUpdate | null; pushed?: true }
  /** The Stress load is ready to play; its increments are what a main-thread adapter needs. */
  | { type: 'stress-ready'; increments: Record<MarketId, Increments> }
  /** Parsing on the main thread: the Stress Feed's connection opened, and one raw message on it. */
  | { type: 'stress-open' }
  | { type: 'raw'; text: string }
  /** What became of a Paper account command: filled, or refused and why. */
  | { type: 'paper'; id: number; result: PaperResult }
  /** The exported Recording file's bytes. */
  | { type: 'recording'; bytes: ArrayBuffer }
  /**
   * A Recording file was loaded and Replay shows it (Stress mode plays it, `stress`), or it could
   * not be, and why.
   */
  | { type: 'loaded'; name: string; error?: string; stress?: true }
  /** A Market's 1-minute closes for the last hour, in ticks; empty when the fetch failed. */
  | { type: 'sparkline'; market: MarketId; closes: number[] }
