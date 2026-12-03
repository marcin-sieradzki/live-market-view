import type { FrameUpdate, Wanted } from './frame-update.ts'
import type { ReplayCommand } from './session.ts'

export { INTERVAL_MS, INTERVALS, MARKETS } from '../market/market-state.ts'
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
export { BOOK_ROWS, DEPTH_LEVELS, PANELS, TRADE_ROWS } from './frame-update.ts'
export type {
  BookChange,
  BookRow,
  FrameStats,
  FrameUpdate,
  MarketChange,
  Panel,
  SessionClock,
  Wanted,
} from './frame-update.ts'
export { REPLAY_SPEEDS } from './session.ts'
export type { ReplayCommand, ReplaySpeed } from './session.ts'

/** `fixture` plays a recorded file instead of the socket (`?feed=fixture`). */
export type FeedChoice = 'live' | 'fixture'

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
    }
  /** Each pull names the Market and tab the view shows, so the update carries only what they draw. */
  | { type: 'pull'; wanted: Wanted }
  /** Honoured with the fixture Feed only, so Playwright can check worker recovery. */
  | { type: 'crash'; how: WorkerCrash }
  /** A transport bar control (ADR 0005). */
  | { type: 'replay'; command: ReplayCommand }

/** The answer to every pull: null when nothing changed since the last one (ADR 0010). */
export type FromWorker = { type: 'update'; update: FrameUpdate | null }
