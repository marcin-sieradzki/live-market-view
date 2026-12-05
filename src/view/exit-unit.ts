// Apart from exit-units.ts, so the UI store reads the kept unit without loading the trading chunk.

/**
 * What a Take-profit or Stop-loss is typed in (ADR 0019): a price, a % move of the price from
 * the fill (without leverage, so +1 is the price up 1%), or the P&L in dollars after both fees,
 * the number the chart's labels show. The ticket and the Positions tab's Edit form share this.
 */
export type ExitUnit = 'price' | 'percent' | 'pnl'
export const EXIT_UNITS: readonly ExitUnit[] = ['price', 'percent', 'pnl']
export const EXIT_UNIT_KEY = 'live-market-view:exit-unit'

/** The unit kept from the last visit; price when none or not one of ours. */
export function readExitUnit(saved: string | null): ExitUnit {
  return EXIT_UNITS.includes(saved as ExitUnit) ? (saved as ExitUnit) : 'price'
}
