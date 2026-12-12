import {
  baseOf,
  type Estimate,
  type Increments,
  type MarketId,
  type Ticket,
  type TicketEstimate,
} from '../session/protocol.ts'
import { incrementsFor } from './account-panel.ts'
import { basisOfEstimate, exitHint, type ExitUnit } from './exit-units.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import { formatMoney, parseMoney } from './money.ts'
import { trading } from './trading-bridge.ts'
import { setText } from './set-text.ts'

/**
 * The ticket's live estimate (ADR 0017): the worker works it out from the live Book for what the
 * ticket has typed and sends it with the Frame update; the frame loop writes it here, into
 * elements React rendered once, only where the text changed (ADR 0002).
 */

/** What the size field is typed in: dollars, or the Market's base currency. */
export type SizeUnit = 'usd' | 'base'

/**
 * The typed size as the worker takes it: dollars as money, or base currency as size units,
 * rounded down to the Market's size increment. Null when it cannot be read (or nothing is typed).
 */
export function sizeFrom(text: string, unit: SizeUnit, market: MarketId): Ticket['size'] {
  if (unit === 'usd') {
    const usd = parseMoney(text)
    return usd === null ? null : { usd }
  }
  const increment = incrementsFor(market)?.size
  if (!increment) return null
  const units = unitsDown(text, increment)
  return units === null ? null : { units }
}

/** A typed decimal as a count of `increment`, extra places dropped; never through a float. */
function unitsDown(text: string, increment: string): number | null {
  const plain = text.trim().replace(/[,\s]/g, '')
  if (!/^\d{1,9}(\.\d*)?$|^\.\d+$/.test(plain)) return null
  const [whole = '', fraction = ''] = plain.split('.')
  const [stepWhole = '0', stepFraction = ''] = increment.split('.')
  const places = stepFraction.length
  const scaled = BigInt((whole || '0') + fraction.padEnd(places, '0').slice(0, places))
  const units = Number(scaled / BigInt(stepWhole + stepFraction))
  return Number.isSafeInteger(units) ? units : null
}

/** Size units as a plain decimal for the input: no thousands separators. */
function plainUnits(units: number, increment: string): string {
  return formatUnits(units, increment)
    .replace(/,/g, '')
    .replace(/\.?0+$/, '')
}

/**
 * The size field's text for a share of the largest Order the balance allows, from the latest
 * estimate; null while there is none (no Book yet, or Stale).
 */
export function sizeForShare(percent: number, unit: SizeUnit, market: MarketId): string | null {
  const max = trading.estimate?.max
  if (!max) return null
  if (unit === 'usd') {
    const cents = Math.floor((max.usd / 10_000) * (percent / 100))
    return formatUnits(cents, '0.01').replace(/,/g, '')
  }
  const increment = incrementsFor(market)?.size
  if (!increment) return null
  return plainUnits(Math.floor((max.units * percent) / 100), increment)
}

/** The typed size in the other unit, from the latest estimate's Fill; '' when there is none. */
export function sizeSwitched(to: SizeUnit, market: MarketId): string {
  const order = trading.estimate?.order
  if (!order?.filled) return ''
  if (to === 'usd')
    return formatUnits(Math.round(order.notional / 10_000), '0.01').replace(/,/g, '')
  const increment = incrementsFor(market)?.size
  return increment ? plainUnits(order.size, increment) : ''
}

const roots = new Set<HTMLElement>()
const shown = new WeakMap<Element, string>()
let painted: TicketEstimate | null | undefined
let changed = true

/** Called by the ticket with the element holding its `data-estimate` fields. */
export function attachEstimate(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return undefined
  roots.add(element)
  changed = true
  return () => roots.delete(element)
}

function write(element: Element, text: string): void {
  if (shown.get(element) === text) return
  setText(element, text)
  shown.set(element, text)
}

/** The ticket's Take-profit and Stop-loss as typed, and the unit they are typed in (ADR 0019). */
export interface TypedExits {
  takeProfit: string
  stopLoss: string
  unit: ExitUnit
}

let typedExits: TypedExits = { takeProfit: '', stopLoss: '', unit: 'price' }

/** Called by the ticket when its exits or their unit change, so the hints under them follow. */
export function setTicketExits(typed: TypedExits): void {
  typedExits = typed
  changed = true
}

/** Under each exit: the price and P&L (or %) it comes to at the estimated fill. */
function exitHints(estimate: TicketEstimate | null, typed: TypedExits): Record<string, string> {
  const basis = basisOfEstimate(estimate)
  const steps = basis && estimate?.order?.filled ? incrementsFor(estimate.order.market) : null
  return {
    'tp-hint': exitHint(typed.takeProfit, typed.unit, basis, steps),
    'sl-hint': exitHint(typed.stopLoss, typed.unit, basis, steps),
  }
}

/** Each field's text for an estimate, '—' where there is nothing to show. */
export function estimateFields(
  estimate: TicketEstimate | null,
  typed: TypedExits = typedExits,
): Record<string, string> {
  const order = estimate?.order
  if (!order?.filled) {
    return {
      ...exitHints(estimate, typed),
      hint: '',
      price: '—',
      slippage: '—',
      crossing: '—',
      fee: '—',
      margin: '—',
      liquidation: '—',
      reason: order ? order.reason : '',
    }
  }
  const steps = incrementsFor(order.market)
  const price = (ticks: number | null) =>
    ticks === null || !steps ? '—' : formatUnits(ticks, steps.price)
  const bps = order.best > 0 ? ((order.slippage * 10_000) / order.best).toFixed(2) : '0.00'
  const levels = order.levels === 1 ? '1 Level' : `${order.levels} Levels`
  return {
    ...exitHints(estimate, typed),
    hint: steps
      ? `≈ ${formatUnitsTo(order.size, steps.size, 8)} ${baseOf(order.market)} · ${formatMoney(order.notional)}`
      : `≈ ${formatMoney(order.notional)}`,
    price: price(order.price),
    slippage: `${bps} bps · ${levels}`,
    crossing: crossingText(order, steps),
    fee: formatMoney(order.fee),
    margin: formatMoney(order.margin),
    liquidation: price(order.liquidation),
    reason: '',
  }
}

/** What of a limit Order crosses the Book now, as a taker; the rest rests as maker. */
function crossingText(order: Estimate, steps: Increments | null): string {
  if (order.rests === undefined) return '—'
  const crossed = order.size - order.rests
  if (crossed === 0) return 'None: it rests, 0.02% maker'
  const levels = order.levels === 1 ? '1 Level' : `${order.levels} Levels`
  const what =
    order.rests === 0
      ? 'All of it'
      : steps
        ? `${formatUnitsTo(crossed, steps.size, 3).replace(/\.?0+$/, '')} ${baseOf(order.market)}`
        : 'Part of it'
  return `${what} over ${levels} at 0.05% taker`
}

/** Writes the latest estimate; cheap when it has not changed. Called by the frame loop. */
export function paintEstimate(): void {
  const estimate = trading.estimate
  if (estimate !== painted) changed = true
  if (!changed) return
  changed = false
  painted = estimate
  const fields = estimateFields(estimate)
  for (const root of roots) {
    for (const field of root.querySelectorAll<HTMLElement>('[data-estimate]')) {
      const text = fields[field.dataset.estimate ?? '']
      if (text === undefined) continue
      write(field, text)
      if (field.dataset.estimate === 'reason') field.hidden = text === ''
    }
  }
}
