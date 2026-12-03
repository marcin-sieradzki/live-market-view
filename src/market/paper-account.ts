import { MARKETS, type Increments, type MarketId } from '../feed/events.ts'
import type { BookSide } from './book.ts'
import type { MarketEvent, MarketState } from './market-state.ts'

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
/** 0.02% of the notional, charged on a resting limit Order's Fill. */
const MAKER_FEE = { per: 2n, of: 10_000n }
/** More resting Orders than this are refused, so the Orders tab keeps a fixed set of rows. */
export const MAX_ORDERS = 20

interface Rate {
  per: bigint
  of: bigint
}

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
}

/** A limit Order waiting for a Trade to print through its price. */
export interface RestingOrder {
  id: number
  market: MarketId
  side: OrderSide
  /** Units of the Market's size increment. */
  size: number
  /** Ticks. */
  price: number
  /** When it was placed, ms since the epoch. */
  placedAt: number
  /** Margin and maker fee set aside from the balance until it fills or is cancelled. */
  reserved: number
}

export interface PaperAccount {
  /** Free money: what is not set aside as a Position's Margin or for a resting Order. */
  balance: number
  positions: Partial<Record<MarketId, Position>>
  /** Resting limit Orders, oldest first. */
  orders: RestingOrder[]
  nextOrderId: number
}

/** A market Order, sized in money to spend or in units of the Market's size increment. */
export interface MarketOrder {
  market: MarketId
  side: OrderSide
  size: { usd: number } | { units: number }
}

/** A limit Order: a market Order's fields and a price in ticks. */
export interface LimitOrder extends MarketOrder {
  price: number
}

/** A resting Order as the view shows it. */
export interface OrderValue {
  id: number
  market: MarketId
  side: OrderSide
  size: number
  /** Ticks. */
  price: number
  placedAt: number
  /** The Market's Mid price in ticks, rounded; null while a side of the Book is empty. */
  mid: number | null
}

export interface FilledResult {
  filled: true
  market: MarketId
  side: OrderSide
  /** Units filled. */
  size: number
  /** The average fill price, rounded to the tick. */
  price: number
  notional: number
  fee: number
  /** Levels of the Book the Order walked; 0 for a resting Order a Trade printed through. */
  levels: number
  /** The resting Order this Fill came from. */
  order?: number
  /** A crossing limit's part that was left over and now rests. */
  resting?: OrderValue
  /** Why the left-over part of a crossing limit could not rest. */
  unrested?: string
}

export type OrderResult =
  | FilledResult
  /** A limit Order placed and resting, nothing filled yet. */
  | { filled: false; resting: OrderValue; reason?: undefined }
  | { filled: false; cancelled: OrderValue; reason?: undefined }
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
}

export interface AccountValue {
  balance: number
  /** Balance plus every Position's Margin and unrealised P&L. */
  equity: number
  unrealised: number
  positions: PositionValue[]
  orders: OrderValue[]
}

export function createPaperAccount(): PaperAccount {
  return { balance: STARTING_BALANCE, positions: {}, orders: [], nextOrderId: 1 }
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
function walk(
  side: BookSide,
  size: MarketOrder['size'],
  scale: Scale,
  limit?: { side: OrderSide; price: number },
): Walk {
  const out: Walk = { fills: [], priceUnits: 0n, units: 0, exhausted: false }
  // Left to spend, in the same units as price × units × num.
  let budget = 'usd' in size ? BigInt(size.usd) * scale.den : 0n
  let wanted = 'units' in size ? size.units : 0
  const { prices, sizes } = side
  for (let i = prices.length - 1; i >= 0; i -= 1) {
    const price = prices[i]!
    // A limit Order takes only Levels at its price or better.
    if (limit && (limit.side === 'buy' ? price > limit.price : price < limit.price)) return out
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

interface Settled {
  notional: number
  fee: number
}

/**
 * Applies Fills on one side to the Market's one Position (ADR 0017): it opens or adds to it, or
 * reduces it and, when larger, flips it. Refused (not enough balance), nothing changes.
 */
function settle(
  account: PaperAccount,
  market: MarketId,
  side: OrderSide,
  taken: Pick<Walk, 'fills' | 'priceUnits' | 'units'>,
  scale: Scale,
  rate: Rate,
): Settled | string {
  const notional = Number(divide(taken.priceUnits * scale.num, scale.den))
  const fee = Number(divide(taken.priceUnits * scale.num * rate.per, scale.den * rate.of))
  const held = account.positions[market]
  const sameSide = !held || (held.side === 'long') === (side === 'buy')
  const closing = sameSide ? 0 : Math.min(held.size, taken.units)
  const closeNotional =
    closing === taken.units
      ? notional
      : Number(divide(priceUnitsOfFirst(taken.fills, closing) * scale.num, scale.den))
  const openNotional = notional - closeNotional
  const opening = taken.units - closing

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
    if (balance < 0) return 'This Order needs more than the available balance.'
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
        }
  }
  account.balance = balance
  if (next) account.positions[market] = next
  else delete account.positions[market]
  return { notional, fee }
}

/** Why the Market's Book cannot take an Order now, or null when it can. */
function bookRefusal(state: MarketState, market: MarketId): string | null {
  const data = state.markets[market]
  if (!data.increments || data.book.seq < 0) return 'The Book has not arrived yet.'
  if (data.book.stale) return 'The Book is Stale: Orders wait until it is rebuilt.'
  return null
}

/** Fills a market Order at once by walking the live Book (ADR 0017). */
export function placeMarketOrder(
  account: PaperAccount,
  state: MarketState,
  order: MarketOrder,
): OrderResult {
  const { market, side, size } = order
  const data = state.markets[market]
  if ('usd' in size && size.usd < MIN_ORDER) return refuse('An Order must be at least $10.')
  const notReady = bookRefusal(state, market)
  if (notReady) return refuse(notReady)
  const scale = scaleOf(data.increments!)
  const taken = walk(side === 'buy' ? data.book.asks : data.book.bids, size, scale)
  if (taken.exhausted) return refuse('The Book is too thin to fill this size.')
  if (taken.units === 0) return refuse('This size is smaller than one size increment.')
  const settled = settle(account, market, side, taken, scale, TAKER_FEE)
  if (typeof settled === 'string') return refuse(settled)
  return filled(market, side, taken, settled)
}

function filled(
  market: MarketId,
  side: OrderSide,
  taken: Pick<Walk, 'fills' | 'priceUnits' | 'units'>,
  settled: Settled,
): FilledResult {
  return {
    filled: true,
    market,
    side,
    size: taken.units,
    price: Number(divide(taken.priceUnits, BigInt(taken.units))),
    notional: settled.notional,
    fee: settled.fee,
    levels: taken.fills.length,
  }
}

/** The Mid price in ticks, rounded; null while a side of the Book is empty. */
function midOf(state: MarketState, market: MarketId): number | null {
  const { book } = state.markets[market]
  const bid = book.bids.prices.at(-1)
  const ask = book.asks.prices.at(-1)
  return bid === undefined || ask === undefined ? null : Number(divide(BigInt(bid + ask), 2n))
}

function orderValue(order: RestingOrder, state: MarketState): OrderValue {
  const { id, market, side, size, price, placedAt } = order
  return { id, market, side, size, price, placedAt, mid: midOf(state, market) }
}

/**
 * What a resting Order sets aside: the Margin and maker fee of the part that would open or add to
 * a Position now. The part that would reduce one needs nothing; it is settled when it fills.
 */
function reserveFor(
  account: PaperAccount,
  market: MarketId,
  side: OrderSide,
  units: number,
  price: number,
  scale: Scale,
): number {
  const held = account.positions[market]
  const reducing = held && (held.side === 'long') !== (side === 'buy') ? held.size : 0
  const opening = Math.max(0, units - reducing)
  const priceUnits = BigInt(price) * BigInt(opening)
  const notional = divide(priceUnits * scale.num, scale.den)
  const fee = divide(priceUnits * scale.num * MAKER_FEE.per, scale.den * MAKER_FEE.of)
  return Number(notional + fee)
}

/**
 * Places a limit Order (ADR 0017). One that already crosses the Book fills at once as a taker, up
 * to its price; what is left rests until a Trade prints through its price, or it is cancelled.
 */
export function placeLimitOrder(
  account: PaperAccount,
  state: MarketState,
  order: LimitOrder,
  at: number,
): OrderResult {
  const { market, side, size, price } = order
  if (!Number.isSafeInteger(price) || price <= 0) return refuse('A limit price must be above zero.')
  if ('usd' in size && size.usd < MIN_ORDER) return refuse('An Order must be at least $10.')
  const notReady = bookRefusal(state, market)
  if (notReady) return refuse(notReady)
  const data = state.markets[market]
  const scale = scaleOf(data.increments!)
  const units =
    'usd' in size
      ? Number((BigInt(size.usd) * scale.den) / (BigInt(price) * scale.num))
      : size.units
  if (units <= 0) return refuse('This size is smaller than one size increment.')
  if ('units' in size) {
    const notional = divide(BigInt(price) * BigInt(units) * scale.num, scale.den)
    if (notional < BigInt(MIN_ORDER)) return refuse('An Order must be at least $10.')
  }
  // Taker fees on the crossing part may cost more than the maker fee the reserve counts on.
  const worst = reserveFor(account, market, side, units, price, scale)
  const takerExtra = Number(
    divide(BigInt(price) * BigInt(units) * scale.num * 3n, scale.den * TAKER_FEE.of),
  )
  if (worst + takerExtra > account.balance)
    return refuse('This Order needs more than the available balance.')

  const book = side === 'buy' ? data.book.asks : data.book.bids
  const taken = walk(book, { units }, scale, { side, price })
  let result: OrderResult | null = null
  if (taken.units > 0) {
    const settled = settle(account, market, side, taken, scale, TAKER_FEE)
    if (typeof settled === 'string') return refuse(settled)
    result = filled(market, side, taken, settled)
  }
  const left = units - taken.units
  if (left === 0) return result!
  if (account.orders.length >= MAX_ORDERS) {
    const full = `At most ${MAX_ORDERS} Orders can rest at once.`
    return result ? { ...result, unrested: full } : refuse(full)
  }
  const reserved = Math.min(account.balance, reserveFor(account, market, side, left, price, scale))
  const resting: RestingOrder = {
    id: account.nextOrderId++,
    market,
    side,
    size: left,
    price,
    placedAt: at,
    reserved,
  }
  account.balance -= reserved
  account.orders.push(resting)
  const shown = orderValue(resting, state)
  return result ? { ...result, resting: shown } : { filled: false, resting: shown }
}

/** Cancels a resting Order, returning what it set aside to the balance. */
export function cancelOrder(account: PaperAccount, state: MarketState, id: number): OrderResult {
  const index = account.orders.findIndex((order) => order.id === id)
  if (index < 0) return refuse('That Order is no longer open.')
  const [order] = account.orders.splice(index, 1)
  account.balance += order!.reserved
  return { filled: false, cancelled: orderValue(order!, state) }
}

/**
 * Applies one live market event to the Paper account, after market state has taken it. A Trade
 * that prints through a resting Order's price (strictly better) fills the whole Order at that
 * price, as maker (ADR 0017); while the Book is Stale nothing fills. Returns the Fills.
 */
export function applyMarketEvent(
  account: PaperAccount,
  state: MarketState,
  event: MarketEvent,
): FilledResult[] {
  if (event.kind !== 'trade' || account.orders.length === 0) return []
  const data = state.markets[event.market]
  if (data.book.stale || !data.increments) return []
  const scale = scaleOf(data.increments)
  const fills: FilledResult[] = []
  for (const order of [...account.orders]) {
    if (order.market !== event.market) continue
    const through = order.side === 'buy' ? event.price < order.price : event.price > order.price
    if (!through) continue
    account.balance += order.reserved
    const taken = {
      fills: [{ price: order.price, units: order.size }],
      priceUnits: BigInt(order.price) * BigInt(order.size),
      units: order.size,
    }
    const settled = settle(account, order.market, order.side, taken, scale, MAKER_FEE)
    if (typeof settled === 'string') {
      // The Position changed since it was placed and the balance no longer covers it: it waits.
      account.balance -= order.reserved
      continue
    }
    account.orders.splice(account.orders.indexOf(order), 1)
    fills.push({ ...filled(order.market, order.side, taken, settled), levels: 0, order: order.id })
  }
  return fills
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
    })
  }
  for (const order of account.orders) held += order.reserved
  return {
    balance: account.balance,
    equity: account.balance + held + unrealised,
    unrealised,
    positions,
    orders: account.orders.map((order) => orderValue(order, state)),
  }
}
