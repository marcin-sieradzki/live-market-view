import type { FrameUpdate, Wanted } from './frame-update.ts'
import type { Increments, MarketEvent, MarketId } from '../market/market-state.ts'
import type { ReplayCommand } from './session.ts'
import type { StressSettings } from './stress.ts'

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
export { STRESS_AFTER, STRESS_LOADS } from './stress.ts'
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
    }
  /** Each pull names the Market and tab the view shows, so the update carries only what they draw. */
  | { type: 'pull'; wanted: Wanted }
  /** Honoured with the fixture Feed only, so Playwright can check worker recovery. */
  | { type: 'crash'; how: WorkerCrash }
  /** A transport bar control (ADR 0005). */
  | { type: 'replay'; command: ReplayCommand }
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
