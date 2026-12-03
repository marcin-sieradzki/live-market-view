import type {
  AccountValue,
  Increments,
  MarketId,
  OrderResult,
  ToWorker,
} from '../session/protocol.ts'

/** What the trading chunk does when the frame loop calls on it. */
export interface TradingView {
  paint(): void
  reply(id: number, result: OrderResult): void
  /** The worker was restarted: Orders it was asked for will get no answer. */
  restarted(): void
}

/**
 * The frame loop's side of the trading UI, which loads in its own chunk after the first live
 * Frame (ADR 0017). The frame loop keeps the latest account and its Markets' increments here; the
 * chunk reads them when it paints, so nothing is lost before it arrives.
 */
export const trading = {
  account: null as AccountValue | null,
  markets: null as Record<MarketId, { increments: Increments | null }> | null,
  post: null as ((message: ToWorker) => void) | null,
  view: null as TradingView | null,
}
