import { MARKETS, type Increments, type MarketId } from '../feed/events.ts'
import type { BookSide } from './book.ts'
import type { MarketState } from './market-state.ts'

/**
 * The Paper account (ADR 0017): pure, beside market state in the worker. It reads the Book to walk
 * its Levels and never changes it. Money is whole millionths of a dollar and every product of a
 * price and a size is worked out in BigInt, so fees and P&L add up exactly (ADR 0011).
 */

/** Millionths of a dollar in one dollar: the unit of every amount of money here. */
export const MONEY_PER_USD = 1_000_000
export const STARTING_BALANCE = 10_000 * MONEY_PER_USD
/** Under this an Order is refused. */
export const MIN_ORDER = 10 * MONEY_PER_USD
/** 0.05% of the notional, charged on every Fill that takes from the Book. */
const TAKER_FEE = { per: 5n, of: 10_000n }

export type OrderSide = 'buy' | 'sell'
export type PositionSide = 'long' | 'short'

export interface Position {
  side: PositionSide
  /** Units of the Market's size increment. */
  size: number
  /** What the open size cost: the notional of its Fills, in money. */
  cost: number
  /** Set aside from the balance for this Position alone. */
  margin: number
  leverage: number
  /** Ticks: a Trade at or through it closes the Position at market (ADR 0017). Null when unset. */
  takeProfit: number | null
  stopLoss: number | null
}

export interface PaperAccount {
  /** Free money: what is not set aside as a Position's Margin. */
  balance: number
  positions: Partial<Record<MarketId, Position>>
}

/** A market Order, sized in money to spend or in units of the Market's size increment. */
export interface MarketOrder {
  market: MarketId
  side: OrderSide
  size: { usd: number } | { units: number }
  /** Ticks, set on the Position the Order opens or adds to; none leaves the Position's as they are. */
  takeProfit?: number | null
  stopLoss?: number | null
}

/** A Position's Take-profit and Stop-loss, as set or cleared on the Positions tab. */
export interface Exits {
  market: MarketId
  takeProfit: number | null
  stopLoss: number | null
}

export type ExitsResult = { set: true } | { set: false; reason: string }

/** Why a Position closed by itself. */
export type ExitReason = 'take-profit' | 'stop-loss'

export type OrderResult =
  | {
      filled: true
      market: MarketId
      side: OrderSide
      /** Units filled. */
      size: number
      /** The average fill price, rounded to the tick. */
      price: number
      notional: number
      fee: number
      /** Levels of the Book the Order walked. */
      levels: number
    }
  | { filled: false; reason: string }

/** A Position as the view shows it, valued at the Mid price. */
export interface PositionValue {
  market: MarketId
  side: PositionSide
  size: number
  leverage: number
  /** Ticks, rounded. */
  entry: number
  /** The Mid price in ticks, rounded; null while a side of the Book is empty. */
  mid: number | null
  margin: number
  unrealised: number
  takeProfit: number | null
  stopLoss: number | null
}

export interface AccountValue {
  balance: number
  /** Balance plus every Position's Margin and unrealised P&L. */
  equity: number
  unrealised: number
  positions: PositionValue[]
}

export function createPaperAccount(): PaperAccount {
  return { balance: STARTING_BALANCE, positions: {} }
}

/** Money for (ticks × units) is `ticks × units × num ÷ den`, exactly. */
interface Scale {
  num: bigint
  den: bigint
}

function decimalAsFraction(value: string): { whole: bigint; places: number } {
  const [int = '0', fraction = ''] = value.split('.')
  return { whole: BigInt(int + fraction), places: fraction.length }
}

function scaleOf(increments: Increments): Scale {
  const tick = decimalAsFraction(increments.price)
  const unit = decimalAsFraction(increments.size)
  return {
    num: tick.whole * unit.whole * BigInt(MONEY_PER_USD),
    den: 10n ** BigInt(tick.places + unit.places),
  }
}

/** a ÷ b for non-negative a and positive b, halves rounded up. */
function divide(a: bigint, b: bigint): bigint {
  return (2n * a + b) / (2n * b)
}

/** a × b ÷ c for safe integers, rounded, with no float in between. */
function mulDiv(a: number, b: number, c: number): number {
  const product = BigInt(a) * BigInt(b)
  const sign = product < 0n ? -1n : 1n
  return Number(sign * divide(sign * product, BigInt(c)))
}

interface Walk {
  /** Units taken at each price, best first. */
  fills: { price: number; units: number }[]
  /** Σ price × units, in BigInt. */
  priceUnits: bigint
  units: number
  /** Every Level of the side was taken and the Order still wanted more. */
  exhausted: boolean
}

/** Takes from one side of the Book, best Level first, until the size is reached. */
function walk(side: BookSide, size: MarketOrder['size'], scale: Scale): Walk {
  const out: Walk = { fills: [], priceUnits: 0n, units: 0, exhausted: false }
  // Left to spend, in the same units as price × units × num.
  let budget = 'usd' in size ? BigInt(size.usd) * scale.den : 0n
  let wanted = 'units' in size ? size.units : 0
  const { prices, sizes } = side
  for (let i = prices.length - 1; i >= 0; i -= 1) {
    const price = prices[i]!
    const resting = sizes.get(price)!
    let take: number
    if ('usd' in size) {
      const each = BigInt(price) * scale.num
      const affordable = budget / each
      take = affordable < BigInt(resting) ? Number(affordable) : resting
      budget -= BigInt(take) * each
    } else {
      take = Math.min(wanted, resting)
      wanted -= take
    }
    if (take > 0) {
      out.fills.push({ price, units: take })
      out.priceUnits += BigInt(price) * BigInt(take)
      out.units += take
    }
    if (take < resting) return out
  }
  out.exhausted = 'usd' in size ? budget >= BigInt(prices[0] ?? 0) * scale.num : wanted > 0
  return out
}

/** Σ price × units of the first `units` of a walk's Fills. */
function priceUnitsOfFirst(fills: Walk['fills'], units: number): bigint {
  let total = 0n
  let left = units
  for (const fill of fills) {
    if (left <= 0) break
    const take = Math.min(left, fill.units)
    total += BigInt(fill.price) * BigInt(take)
    left -= take
  }
  return total
}

function refuse(reason: string): OrderResult {
  return { filled: false, reason }
}

/** The Mid price in ticks ×2 (bid + ask), so it stays whole; null while a side is empty. */
function twiceMid(state: MarketState, market: MarketId): number | null {
  const { book } = state.markets[market]
  const bid = book.bids.prices.at(-1)
  const ask = book.asks.prices.at(-1)
  return bid === undefined || ask === undefined ? null : bid + ask
}

/** Why a Take-profit or Stop-loss cannot be set on a Position of this side now, or null. */
function badExits(
  side: PositionSide,
  exits: { takeProfit?: number | null; stopLoss?: number | null },
  mid2: number,
): string | null {
  const { takeProfit, stopLoss } = exits
  const long = side === 'long'
  const above = (price: number) => 2 * price > mid2
  const below = (price: number) => 2 * price < mid2
  if (takeProfit != null && !(long ? above(takeProfit) : below(takeProfit)))
    return `A ${side}'s Take-profit must be ${long ? 'above' : 'below'} the Mid price.`
  if (stopLoss != null && !(long ? below(stopLoss) : above(stopLoss)))
    return `A ${side}'s Stop-loss must be ${long ? 'below' : 'above'} the Mid price.`
  return null
}

/**
 * Fills a market Order at once by walking the live Book (ADR 0017): it opens or adds to the
 * Market's one Position, or reduces it and, when larger, flips it. Refused, nothing changes.
 */
export function placeMarketOrder(
  account: PaperAccount,
  state: MarketState,
  order: MarketOrder,
): OrderResult {
  const { market, side, size } = order
  const withExits = order.takeProfit != null || order.stopLoss != null
  const data = state.markets[market]
  if ('usd' in size && size.usd < MIN_ORDER) return refuse('An Order must be at least $10.')
  if (!data.increments || data.book.seq < 0) return refuse('The Book has not arrived yet.')
  if (data.book.stale) return refuse('The Book is Stale: Orders wait until it is rebuilt.')
  if (withExits) {
    const mid2 = twiceMid(state, market)
    const why = mid2 === null ? null : badExits(side === 'buy' ? 'long' : 'short', order, mid2)
    if (why) return refuse(why)
  }
  const scale = scaleOf(data.increments)
  const taken = walk(side === 'buy' ? data.book.asks : data.book.bids, size, scale)
  if (taken.exhausted) return refuse('The Book is too thin to fill this size.')
  if (taken.units === 0) return refuse('This size is smaller than one size increment.')

  const notional = Number(divide(taken.priceUnits * scale.num, scale.den))
  const fee = Number(divide(taken.priceUnits * scale.num * TAKER_FEE.per, scale.den * TAKER_FEE.of))
  const held = account.positions[market]
  const sameSide = !held || (held.side === 'long') === (side === 'buy')
  const closing = sameSide ? 0 : Math.min(held.size, taken.units)
  const closeNotional =
    closing === taken.units
      ? notional
      : Number(divide(priceUnitsOfFirst(taken.fills, closing) * scale.num, scale.den))
  const openNotional = notional - closeNotional
  const opening = taken.units - closing
  if (withExits && opening === 0)
    return refuse('Take-profit and Stop-loss go with an Order that opens or adds to a Position.')

  let balance = account.balance - fee
  let next: Position | undefined = held
  if (held && closing > 0) {
    const all = closing === held.size
    const cost = all ? held.cost : mulDiv(held.cost, closing, held.size)
    const margin = all ? held.margin : mulDiv(held.margin, closing, held.size)
    const realised = held.side === 'long' ? closeNotional - cost : cost - closeNotional
    balance += margin + realised
    next = all
      ? undefined
      : { ...held, size: held.size - closing, cost: held.cost - cost, margin: held.margin - margin }
  }
  if (opening > 0) {
    const leverage = next?.leverage ?? 1
    const margin = mulDiv(openNotional, 1, leverage)
    balance -= margin
    if (balance < 0) return refuse('This Order needs more than the available balance.')
    next = next
      ? {
          ...next,
          size: next.size + opening,
          cost: next.cost + openNotional,
          margin: next.margin + margin,
        }
      : {
          side: side === 'buy' ? 'long' : 'short',
          size: opening,
          cost: openNotional,
          margin,
          leverage,
          takeProfit: null,
          stopLoss: null,
        }
    if (order.takeProfit != null) next.takeProfit = order.takeProfit
    if (order.stopLoss != null) next.stopLoss = order.stopLoss
  }
  account.balance = balance
  if (next) account.positions[market] = next
  else delete account.positions[market]
  return {
    filled: true,
    market,
    side,
    size: taken.units,
    price: Number(divide(taken.priceUnits, BigInt(taken.units))),
    notional,
    fee,
    levels: taken.fills.length,
  }
}

/** Closes the Market's Position at market, walking the Book. */
export function closePosition(
  account: PaperAccount,
  state: MarketState,
  market: MarketId,
): OrderResult {
  const held = account.positions[market]
  if (!held) return refuse(`There is no ${market} Position to close.`)
  const side = held.side === 'long' ? 'sell' : 'buy'
  return placeMarketOrder(account, state, { market, side, size: { units: held.size } })
}

/**
 * Sets or clears the Market's Take-profit and Stop-loss: a Take-profit on the side the Position
 * gains, a Stop-loss on the side it loses, each judged against the Mid price.
 */
export function setExits(account: PaperAccount, state: MarketState, exits: Exits): ExitsResult {
  const held = account.positions[exits.market]
  if (!held) return { set: false, reason: `There is no ${exits.market} Position.` }
  const mid2 = twiceMid(state, exits.market)
  if (mid2 === null && (exits.takeProfit !== null || exits.stopLoss !== null))
    return { set: false, reason: 'The Book has not arrived yet.' }
  const why = mid2 === null ? null : badExits(held.side, exits, mid2)
  if (why) return { set: false, reason: why }
  held.takeProfit = exits.takeProfit
  held.stopLoss = exits.stopLoss
  return { set: true }
}

/**
 * Checks the Market's Take-profit and Stop-loss against a Trade (ADR 0017: Trades, not the Mid
 * price); one that the Trade reached closes the Position by walking the Book. When the Book cannot
 * take the close (Stale, or too thin), nothing changes and the exit stays armed for the next Trade.
 */
export function checkExits(
  account: PaperAccount,
  state: MarketState,
  trade: { market: MarketId; price: number },
): { market: MarketId; reason: ExitReason; result: OrderResult & { filled: true } } | null {
  const held = account.positions[trade.market]
  if (!held) return null
  const { price } = trade
  const long = held.side === 'long'
  // A Position saved before exits existed has neither field.
  const tp = held.takeProfit ?? null
  const sl = held.stopLoss ?? null
  // The Stop-loss first, as in catch-up, should one Trade ever reach both.
  const reason: ExitReason | null =
    sl !== null && (long ? price <= sl : price >= sl)
      ? 'stop-loss'
      : tp !== null && (long ? price >= tp : price <= tp)
        ? 'take-profit'
        : null
  if (!reason) return null
  const result = closePosition(account, state, trade.market)
  return result.filled ? { market: trade.market, reason, result } : null
}

/** The account as the view shows it, each Position valued at the Mid price (ADR 0017). */
export function valueAccount(account: PaperAccount, state: MarketState): AccountValue {
  const positions: PositionValue[] = []
  let unrealised = 0
  let held = 0
  for (const market of MARKETS) {
    const position = account.positions[market]
    if (!position) continue
    const data = state.markets[market]
    const bid = data.book.bids.prices.at(-1)
    const ask = data.book.asks.prices.at(-1)
    const scale = data.increments ? scaleOf(data.increments) : null
    let pnl = 0
    let mid: number | null = null
    let entry = 0
    if (scale) {
      entry = Number(divide(BigInt(position.cost) * scale.den, BigInt(position.size) * scale.num))
      if (bid !== undefined && ask !== undefined) {
        mid = Number(divide(BigInt(bid + ask), 2n))
        const value = Number(
          divide(BigInt(bid + ask) * BigInt(position.size) * scale.num, 2n * scale.den),
        )
        pnl = position.side === 'long' ? value - position.cost : position.cost - value
      }
    }
    unrealised += pnl
    held += position.margin
    positions.push({
      market,
      side: position.side,
      size: position.size,
      leverage: position.leverage,
      entry,
      mid,
      margin: position.margin,
      unrealised: pnl,
      takeProfit: position.takeProfit ?? null,
      stopLoss: position.stopLoss ?? null,
    })
  }
  return {
    balance: account.balance,
    equity: account.balance + held + unrealised,
    unrealised,
    positions,
  }
}
