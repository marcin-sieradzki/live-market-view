import type { FrameUpdate } from './frame-update.ts'

export { MARKETS } from '../market/market-state.ts'
export type { ConnectionState, Increments, MarketId, Trade } from '../market/market-state.ts'
export { BOOK_ROWS } from './frame-update.ts'
export type { BookChange, BookRow, FrameStats, FrameUpdate, MarketChange } from './frame-update.ts'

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
  | { type: 'pull' }
  /** Honoured with the fixture Feed only, so Playwright can check worker recovery. */
  | { type: 'crash'; how: WorkerCrash }

/** The answer to every pull: null when nothing changed since the last one (ADR 0010). */
export type FromWorker = { type: 'update'; update: FrameUpdate | null }
