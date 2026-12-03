import type { FrameUpdate, Wanted } from './frame-update.ts'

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
  Wanted,
} from './frame-update.ts'

/** `fixture` plays a recorded file instead of the socket (`?feed=fixture`). */
export type FeedChoice = 'live' | 'fixture'

/** Each pull names the Market and tab the view shows, so the update carries only what they draw. */
export type ToWorker = { type: 'start'; feed: FeedChoice } | { type: 'pull'; wanted: Wanted }

/** The answer to every pull: null when nothing changed since the last one (ADR 0010). */
export type FromWorker = { type: 'update'; update: FrameUpdate | null }
