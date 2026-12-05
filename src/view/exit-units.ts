import {
  percentOf,
  pnlClosedAt,
  priceForPercent,
  priceForPnl,
  type Held,
  type Increments,
  type PositionValue,
  type TicketEstimate,
} from '../session/protocol.ts'
import { EXIT_UNITS, type ExitUnit } from './exit-unit.ts'
import { formatUnits } from './format.ts'
import { formatMoney, parseMoney, parsePrice } from './money.ts'

export { EXIT_UNIT_KEY, EXIT_UNITS, readExitUnit, type ExitUnit } from './exit-unit.ts'

/** What % and P&L $ are worked out from: the fill price in ticks and the Position held there. */
export interface ExitBasis {
  fill: number
  held: Held
}

/** The ticket's basis: its estimated fill and the Position the Order would leave. */
export function basisOfEstimate(estimate: TicketEstimate | null): ExitBasis | null {
  const order = estimate?.order
  return order?.filled && order.position ? { fill: order.price, held: order.position } : null
}

/** An open Position's basis: its entry price. */
export function basisOfPosition(position: PositionValue): ExitBasis {
  return { fill: position.entry, held: position }
}

const PERCENT = /^([+-]?)(\d{1,4})(?:\.(\d{0,2}))?%?$/
const SIGNED_MONEY = /^([+-]?)(.*)$/

/**
 * A typed exit as a price in ticks, an empty field as none (`null`), or why it cannot be read.
 * The worker still judges the price against the Mid price and the liquidation price.
 */
export function readExit(
  text: string,
  unit: ExitUnit,
  name: string,
  basis: ExitBasis | null,
  steps: Increments | null,
): number | null | { reason: string } {
  const typed = text.trim()
  if (typed === '') return null
  if (!steps) return { reason: 'The Market has not arrived yet.' }
  if (unit === 'price') {
    const ticks = parsePrice(typed, steps.price)
    return ticks ?? { reason: `Type the ${name} as a price in steps of ${steps.price}.` }
  }
  if (!basis)
    return { reason: 'Type a size first: % and P&L $ are worked out from the estimated fill.' }
  if (unit === 'percent') {
    const read = PERCENT.exec(typed.replace(/\s/g, ''))
    const moved = read
      ? Number(read[2]! + (read[3] ?? '').padEnd(2, '0')) * (read[1] === '-' ? -1 : 1)
      : null
    const ticks = moved === null ? null : priceForPercent(basis.fill, moved)
    return ticks ?? { reason: `Type the ${name} as a % move of the price, such as 1.5 or -1.5.` }
  }
  const [, sign, amount] = SIGNED_MONEY.exec(typed.replace(/\s/g, ''))!
  const money = parseMoney(amount!)
  if (money === null) return { reason: `Type the ${name} as a P&L in dollars, such as 25 or -25.` }
  const ticks = priceForPnl(basis.held, sign === '-' ? -money : money, steps)
  return ticks ?? { reason: `No price makes the ${name} that P&L.` }
}

const signedPercent = (hundredths: number) =>
  (hundredths < 0 ? '-' : '+') + (Math.abs(hundredths) / 100).toFixed(2)

/** A price in ticks as the text a field in this unit would hold; '' when it cannot be worked out. */
export function exitText(
  ticks: number | null,
  unit: ExitUnit,
  basis: ExitBasis | null,
  steps: Increments | null,
): string {
  if (ticks === null || !steps) return ''
  if (unit === 'price') return formatUnits(ticks, steps.price)
  if (!basis) return ''
  if (unit === 'percent') return signedPercent(percentOf(basis.fill, ticks))
  const cents = Math.round(pnlClosedAt(basis.held, ticks, steps) / 10_000)
  return (cents < 0 ? '-' : '+') + formatUnits(Math.abs(cents), '0.01').replace(/,/g, '')
}

/** Under a field: the two views of the exit that were not typed; '' when there is nothing to say. */
export function exitHint(
  text: string,
  unit: ExitUnit,
  basis: ExitBasis | null,
  steps: Increments | null,
): string {
  if (!basis || !steps) return ''
  const ticks = readExit(text, unit, '', basis, steps)
  if (typeof ticks !== 'number') return ''
  const views: Record<ExitUnit, string> = {
    price: formatUnits(ticks, steps.price),
    percent: signedPercent(percentOf(basis.fill, ticks)) + '%',
    pnl: formatMoney(pnlClosedAt(basis.held, ticks, steps), true),
  }
  return EXIT_UNITS.filter((other) => other !== unit)
    .map((other) => views[other])
    .join(' · ')
}

/** Whether "Stop-loss to breakeven" is offered: the Mid price is beyond Breakeven, in profit. */
export function pastBreakeven(
  position: Pick<PositionValue, 'side' | 'mid' | 'breakeven'>,
): boolean {
  const { side, mid, breakeven } = position
  if (mid === null || breakeven === null) return false
  return side === 'long' ? mid > breakeven : mid < breakeven
}
