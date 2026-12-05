import type { MarketId } from '../session/protocol.ts'
import { incrementsFor } from './account-panel.ts'
import type { Exits } from './exit-drag.ts'
import { readExit, type ExitBasis, type ExitUnit } from './exit-units.ts'

export const PRICE_INPUT =
  'font-number h-[34px] w-full min-w-0 rounded-[9px] border-0 bg-raise px-2.5 text-[13px] text-fg shadow-[inset_0_0_0_1px_var(--hair)] placeholder:text-mut'

/**
 * Typed Take-profit and Stop-loss as prices in ticks, an empty field none (`null`), or why they
 * cannot be read. Typed as a % or a P&L (ADR 0019), they are worked out from `basis`. The worker
 * judges the prices against the Mid price.
 */
export function exitsFrom(
  market: MarketId,
  takeProfit: string,
  stopLoss: string,
  unit: ExitUnit = 'price',
  basis: ExitBasis | null = null,
): Exits | { reason: string } {
  const steps = incrementsFor(market)
  const tp = readExit(takeProfit, unit, 'Take-profit', basis, steps)
  if (tp !== null && typeof tp === 'object') return tp
  const sl = readExit(stopLoss, unit, 'Stop-loss', basis, steps)
  if (sl !== null && typeof sl === 'object') return sl
  return { takeProfit: tp, stopLoss: sl }
}
