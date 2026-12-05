import type {
  AccountView,
  Increments,
  MarketId,
  News,
  PaperResult,
  TicketEstimate,
  ToWorker,
} from '../session/protocol.ts'
import type { ChartLayout } from './chart-painter.ts'
import type { Palette } from './palette.ts'

/** What the trading chunk does when the frame loop calls on it. */
export interface TradingView {
  paint(): void
  reply(id: number, result: PaperResult): void
  /** The worker was restarted: Orders it was asked for will get no answer. */
  restarted(): void
  /** Toasts for the `news` waiting, emptying it; returns what to announce (ADR 0014 addition). */
  tell(): string[]
  /** The Paper account's lines for the shown Market, on the chart's top canvas (ADR 0012). */
  lines(
    ctx: CanvasRenderingContext2D,
    layout: ChartLayout,
    market: MarketId,
    increment: string,
    palette: Palette,
  ): void
  /**
   * A pointer event on the chart, before the chart pans with it (ADR 0019): `claimed` when the
   * press is on a Take-profit or Stop-loss line, `over` when a mouse could grab one there.
   */
  exitPointer(
    type: 'down' | 'move' | 'up' | 'cancel',
    id: number,
    pointerType: string,
    x: number,
    y: number,
  ): 'claimed' | 'over' | null
}

/**
 * The frame loop's side of the trading UI, which loads in its own chunk after the first live
 * Frame (ADR 0017). The frame loop keeps the latest account and its Markets' increments here; the
 * chunk reads them when it paints, so nothing is lost before it arrives.
 */
export const trading = {
  account: null as AccountView | null,
  /** What the ticket's typed Order would get on the live Book, as the worker last sent it. */
  estimate: null as TicketEstimate | null,
  markets: null as Partial<Record<MarketId, { increments: Increments | null }>> | null,
  /** What the account did by itself, from Frame updates, until the trading chunk tells it. */
  news: [] as News[],
  post: null as ((message: ToWorker) => void) | null,
  /** The Market picker's hand for each Market's 1-hour closes as they come (ADR 0018). */
  sparkline: null as ((market: MarketId, closes: number[]) => void) | null,
  view: null as TradingView | null,
}
