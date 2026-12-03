import type { FrameUpdate } from './frame-update.ts'
import type { ReplayCommand } from './session.ts'

export { INTERVAL_MS, INTERVALS, MARKETS } from '../market/market-state.ts'
export type {
  Candle,
  ConnectionState,
  Increments,
  Interval,
  MarketId,
  Trade,
} from '../market/market-state.ts'
export { BOOK_ROWS } from './frame-update.ts'
export type {
  BookChange,
  BookRow,
  FrameStats,
  FrameUpdate,
  MarketChange,
  SessionClock,
} from './frame-update.ts'
export { REPLAY_SPEEDS } from './session.ts'
export type { ReplayCommand, ReplaySpeed } from './session.ts'

/** `fixture` plays a recorded file instead of the socket (`?feed=fixture`). */
export type FeedChoice = 'live' | 'fixture'

export type ToWorker =
  | { type: 'start'; feed: FeedChoice }
  | { type: 'pull' }
  | { type: 'replay'; command: ReplayCommand }

/** The answer to every pull: null when nothing changed since the last one (ADR 0010). */
export type FromWorker = { type: 'update'; update: FrameUpdate | null }
