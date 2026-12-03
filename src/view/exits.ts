import type { MarketId } from '../session/protocol.ts'
import { incrementsFor } from './account-panel.ts'
import { parsePrice } from './money.ts'

export const PRICE_INPUT =
  'font-number h-[34px] w-full min-w-0 rounded-[9px] border-0 bg-raise px-2.5 text-[13px] text-fg shadow-[inset_0_0_0_1px_var(--hair)] placeholder:text-mut'

/**
 * Typed Take-profit and Stop-loss prices as ticks, an empty field none (`null`), or why they
 * cannot be read. The worker judges them against the Mid price.
 */
export function exitsFrom(
  market: MarketId,
  takeProfit: string,
  stopLoss: string,
): { takeProfit: number | null; stopLoss: number | null } | { reason: string } {
  const steps = incrementsFor(market)
  const read = (text: string, name: string): number | null | string => {
    if (text.trim() === '') return null
    if (!steps) return 'The Market has not arrived yet.'
    return (
      parsePrice(text, steps.price) ?? `Type the ${name} as a price in steps of ${steps.price}.`
    )
  }
  const tp = read(takeProfit, 'Take-profit')
  if (typeof tp === 'string') return { reason: tp }
  const sl = read(stopLoss, 'Stop-loss')
  if (typeof sl === 'string') return { reason: sl }
  return { takeProfit: tp, stopLoss: sl }
}
