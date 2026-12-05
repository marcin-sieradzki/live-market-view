import type { Increments } from '../feed/events.ts'

/**
 * The arithmetic of a Position's exits (ADR 0017, 0019), shared by the Paper account in the
 * worker and the view's exit units, drag preview and edit card, so both work out the same
 * number: what a Position makes closed at a price after both fees, and the price for a P&L or a
 * % move. Money is whole millionths of a dollar, worked out in BigInt (ADR 0011).
 */

/** 0.05% of the notional, charged on every Fill that takes from the Book. */
export const TAKER_FEE = { per: 5n, of: 10_000n }

/** Money for (ticks × units) is `ticks × units × num ÷ den`, exactly. */
export interface Scale {
  num: bigint
  den: bigint
}

function decimalAsFraction(value: string): { whole: bigint; places: number } {
  const [int = '0', fraction = ''] = value.split('.')
  return { whole: BigInt(int + fraction), places: fraction.length }
}

const scales = new WeakMap<Increments, Scale>()

export function scaleOf(increments: Increments): Scale {
  let scale = scales.get(increments)
  if (!scale) scales.set(increments, (scale = makeScale(increments)))
  return scale
}

function makeScale(increments: Increments): Scale {
  const tick = decimalAsFraction(increments.price)
  const unit = decimalAsFraction(increments.size)
  return {
    num: tick.whole * unit.whole * 1_000_000n,
    den: 10n ** BigInt(tick.places + unit.places),
  }
}

/** a ÷ b for non-negative a and positive b, halves rounded up. */
export function divide(a: bigint, b: bigint): bigint {
  return (2n * a + b) / (2n * b)
}

/** What of a Position its exits are worked out from: an open one, or the one an Order would leave. */
export interface Held {
  side: 'long' | 'short'
  /** Units of the Market's size increment. */
  size: number
  /** What the size cost: the notional of its Fills, in money. */
  cost: number
  margin: number
  /** Fees paid opening it. */
  fees?: number
}

/** The P&L after fees of closing the whole Position at one price as a taker, as a close works it. */
export function pnlAt(held: Held, price: number, scale: Scale): number {
  const priceUnits = BigInt(price) * BigInt(held.size)
  const notional = Number(divide(priceUnits * scale.num, scale.den))
  const fee = Number(divide(priceUnits * scale.num * TAKER_FEE.per, scale.den * TAKER_FEE.of))
  const realised = held.side === 'long' ? notional - held.cost : held.cost - notional
  // Isolated margin: a close never loses more than the Position's own margin.
  const back = Math.max(held.margin + realised - fee, 0)
  return back - held.margin - (held.fees ?? 0)
}

/** `pnlAt` for a price in ticks of the Market's increments: the chart labels' number. */
export function pnlClosedAt(held: Held, price: number, increments: Increments): number {
  return pnlAt(held, price, scaleOf(increments))
}

/**
 * The price, to the nearest tick, at which closing the whole Position makes this P&L after both
 * fees; null when no price can (a loss past what a long cost, a gain past what a short sold for).
 */
export function priceForPnl(held: Held, pnl: number, increments: Increments): number | null {
  const scale = scaleOf(increments)
  const long = held.side === 'long'
  const fees = held.fees ?? 0
  // The close's notional less its fee pays back the cost, the opening fees and the P&L.
  const money = BigInt(long ? held.cost + fees + pnl : held.cost - fees - pnl)
  if (money <= 0n) return null
  const rate = long ? TAKER_FEE.of - TAKER_FEE.per : TAKER_FEE.of + TAKER_FEE.per
  const ticks = divide(money * scale.den * TAKER_FEE.of, BigInt(held.size) * scale.num * rate)
  return ticks > 0n && ticks <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(ticks) : null
}

/** A price moved by hundredths of a percent (100 is +1%), to the nearest tick; null when none is left. */
export function priceForPercent(fill: number, hundredths: number): number | null {
  const ticks = Math.round((fill * (10_000 + hundredths)) / 10_000)
  return Number.isSafeInteger(ticks) && ticks > 0 ? ticks : null
}

/** How far a price is from the fill, in hundredths of a percent of it, without leverage. */
export function percentOf(fill: number, price: number): number {
  return Math.round(((price - fill) * 10_000) / fill)
}

/**
 * Why a Take-profit or Stop-loss cannot be set on a Position of this side now, or null. `twice`
 * is the best bid plus the best ask: twice the Mid price, in ticks.
 */
export function badExits(
  side: Held['side'],
  exits: { takeProfit?: number | null; stopLoss?: number | null },
  twice: bigint,
): string | null {
  const { takeProfit, stopLoss } = exits
  const long = side === 'long'
  const above = (price: number) => 2n * BigInt(price) > twice
  const below = (price: number) => 2n * BigInt(price) < twice
  if (takeProfit != null && !(long ? above(takeProfit) : below(takeProfit)))
    return `A ${side}'s Take-profit must be ${long ? 'above' : 'below'} the Mid price.`
  if (stopLoss != null && !(long ? below(stopLoss) : above(stopLoss)))
    return `A ${side}'s Stop-loss must be ${long ? 'below' : 'above'} the Mid price.`
  return null
}

/**
 * Why a Stop-loss lies at or beyond the Position's liquidation price, or null: Liquidation would
 * always come first, so such a Stop-loss could never fill.
 */
export function stopLossBeyond(
  side: Held['side'],
  stopLoss: number | null | undefined,
  liquidation: number | null,
): string | null {
  if (stopLoss == null || liquidation === null) return null
  const long = side === 'long'
  if (long ? stopLoss > liquidation : stopLoss < liquidation) return null
  return `A ${side}'s Stop-loss must be ${long ? 'above' : 'below'} its liquidation price.`
}
