import { MARKETS, type Increments, type MarketEvent, type MarketId } from '../feed/events.ts'
import type { BookSide } from './book.ts'
import { readMarket, type MarketState } from './market-state.ts'
import { divide, pnlAt, scaleOf, TAKER_FEE, type Held, type Scale } from './exit-math.ts'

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
/** Liquidation when the margin left falls below 0.5% of the size at the Mid price (ADR 0017). */
const MAINTENANCE = { per: 5n, of: 1_000n }
export const MAX_LEVERAGE = 10
/** 0.02% of the notional, charged on a resting limit Order's Fill. */
const MAKER_FEE = { per: 2n, of: 10_000n }
/** More resting Orders than this are refused, so the Orders tab keeps a fixed set of rows. */
export const MAX_ORDERS = 20
/** Closed trades the History keeps, newest last; the Stats count every one. */
export const HISTORY_LENGTH = 50
/** Drawdown is in millionths of the equity peak. */
const PER_MILLION = 1_000_000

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
  /** Ticks: a Trade at or through it closes the Position at market (ADR 0017). Null when unset. */
  takeProfit: number | null
  stopLoss: number | null
  /** Fees paid opening the size still held, charged to the trade when it closes. */
  fees?: number
  /** Wall time it opened, ms since the epoch: catch-up acts on it only from the next Candle. */
  openedAt?: number
}

/** Why a Position, or part of one, closed: `manual` is a close or an Order on the other side. */
export type CloseReason = 'manual' | 'take-profit' | 'stop-loss' | 'liquidation'

/** One close in the History: the size closed, from its entry to its exit. */
export interface ClosedTrade {
  reason: CloseReason
  market: MarketId
  side: PositionSide
  /** Units closed. */
  size: number
  /** Ticks, rounded: the average entry of the size closed and the average price it closed at. */
  entry: number
  exit: number
  /** The opening fees of the size closed and the closing fee. */
  fees: number
  /** Realised P&L after fees: what the trade added to or took from the account. */
  pnl: number
  /** Wall time of the close, ms since the epoch. */
  at: number
}

/** What the Stats tab shows, kept as trades close and the equity moves. */
export interface TradeStats {
  /** Closed trades, every one since the last Reset. */
  trades: number
  /** Trades whose P&L after fees was above 0. */
  wins: number
  /** The largest and smallest P&L after fees; null before the first trade. */
  best: number | null
  worst: number | null
  /** Σ P&L after fees. */
  realised: number
  /** The highest equity yet, marked to the Mid price. */
  peak: number
  /** The deepest fall of equity from a peak, in millionths of that peak. */
  maxDrawdown: number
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
  /** The leverage it was placed at: a Position it opens gets it. */
  leverage?: number
  /** Ticks, set on the Position when it fills and opens or adds to one; null when unset. */
  takeProfit?: number | null
  stopLoss?: number | null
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
  /** The latest closed trades, oldest first; replaced, never changed in place, when one closes. */
  history: ClosedTrade[]
  stats: TradeStats
}

/** A market Order, sized in money to spend or in units of the Market's size increment. */
export interface MarketOrder {
  market: MarketId
  side: OrderSide
  size: { usd: number } | { units: number }
  /** 1x to 10x, 1x when left out. It sets a new Position's margin; one added to keeps its own. */
  leverage?: number
  /** Ticks, set on the Position the Order opens or adds to; none leaves the Position's as they are. */
  takeProfit?: number | null
  stopLoss?: number | null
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
  takeProfit: number | null
  stopLoss: number | null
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
  /** Realised P&L after fees of what this Fill closed, as the History has it; none when it closed nothing. */
  pnl?: number
}
/** A Position's Take-profit and Stop-loss, as set or cleared on the Positions tab. */
export interface Exits {
  market: MarketId
  takeProfit: number | null
  stopLoss: number | null
}

export type ExitsResult = { set: true } | { set: false; reason: string }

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
  /** What the size cost and the fees paid opening it: with the margin, what `pnlClosedAt` needs. */
  cost: number
  fees: number
  unrealised: number
  /**
   * Ticks: the Mid price at or beyond which the Position is liquidated (at or below for a long, at
   * or above for a short); null when no price can reach it, as for an unleveraged long.
   */
  liquidation: number | null
  takeProfit: number | null
  stopLoss: number | null
  /**
   * The P&L after both fees were the whole Position closed at its Take-profit or Stop-loss price
   * (the taker fee to close, the loss capped at its margin); null when that exit is unset.
   */
  atTakeProfit: number | null
  atStopLoss: number | null
  /**
   * Breakeven in ticks (GLOSSARY): the first price at which closing the whole Position as a taker
   * loses nothing after the fees to open and close it; null until the Market's increments arrive.
   */
  breakeven: number | null
  /**
   * Set while the Market's Book is Stale: its prices are paused, and no Fill, Take-profit,
   * Stop-loss or Liquidation happens on it until the Book is rebuilt (ADR 0007).
   */
  paused?: true
}

/** A Position the account closed by itself, for the History tab and an announcement. */
export interface Closed {
  reason: Exclude<CloseReason, 'manual'>
  market: MarketId
  side: PositionSide
  /** Units closed. */
  size: number
  /** The average fill price, rounded to the tick. */
  price: number
  fee: number
  /** Realised P&L after both fees, as the History has it for the same close. */
  pnl: number
  /** What went back to the balance: the margin left after the loss and the fee, never below 0. */
  returned: number
}

export interface AccountValue {
  balance: number
  /** Balance plus every Position's Margin and unrealised P&L. */
  equity: number
  unrealised: number
  positions: PositionValue[]
  orders: OrderValue[]
  history: readonly ClosedTrade[]
  /** `totalReturn` is equity less the $10,000 the account started with. */
  stats: TradeStats & { totalReturn: number }
}

export function createPaperAccount(): PaperAccount {
  return {
    balance: STARTING_BALANCE,
    positions: {},
    orders: [],
    nextOrderId: 1,
    history: [],
    stats: createStats(),
  }
}

export function createStats(): TradeStats {
  return {
    trades: 0,
    wins: 0,
    best: null,
    worst: null,
    realised: 0,
    peak: STARTING_BALANCE,
    maxDrawdown: 0,
  }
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

type Taken = Pick<Walk, 'fills' | 'priceUnits' | 'units'>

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

type Refusal = { filled: false; reason: string }

function refuse(reason: string): Refusal {
  return { filled: false, reason }
}

/** A refused Fill: nothing changed. */
function refused(reason: string): Filled {
  return { result: refuse(reason), pnl: 0, returned: 0, opened: 0, best: 0 }
}

/** The Position an Order on this side opens or adds to. */
export const positionSideOf = (side: OrderSide): PositionSide => (side === 'buy' ? 'long' : 'short')

/** The Order side that closes a Position. */
const closingSideOf = (position: Position): OrderSide => (position.side === 'long' ? 'sell' : 'buy')

/**
 * Fills a market Order at once by walking the live Book (ADR 0017): it opens or adds to the
 * Market's one Position, or reduces it and, when larger, flips it. Refused, nothing changes.
 */
export function placeMarketOrder(
  account: PaperAccount,
  state: MarketState,
  order: MarketOrder,
  /** Wall time, ms since the epoch, for the History should the Order close anything. */
  at = 0,
): OrderResult {
  const badLeverage = leverageRefusal(order)
  if (badLeverage) return badLeverage
  const { result } = fill(account, state, order, ORDER, { reason: 'manual', at })
  markEquity(account, state)
  return result
}

/** What a Fill that closes a Position, or part of one, writes in the History. */
interface Closing {
  reason: CloseReason
  at: number
}
const UNTIMED: Closing = { reason: 'manual', at: 0 }

/** Why this leverage cannot be used, or null: the one check every Order and estimate makes. */
function leverageRefusal({ leverage = 1 }: { leverage?: number }): Refusal | null {
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > MAX_LEVERAGE)
    return refuse('Leverage is a whole number from 1x to 10x.')
  return null
}

interface FillRules {
  /** The fee: taker when it takes from the Book, maker for a resting Order's Fill. */
  rate: Rate
  /** Refuses under $10, as for an Order the person places; a close or Liquidation takes any size. */
  minimum: boolean
}
const ORDER: FillRules = { rate: TAKER_FEE, minimum: true }
const CLOSE: FillRules = { rate: TAKER_FEE, minimum: false }
const MAKER: FillRules = { rate: MAKER_FEE, minimum: false }

interface Filled {
  result: OrderResult
  /** Realised P&L after fees of what it closed; 0 when it closed nothing. */
  pnl: number
  returned: number
  /** Margin newly set aside for the part that opened or added to a Position. */
  opened: number
  /** The best price on the side walked, in ticks. */
  best: number
}

/** Walks the Book for an Order and nets it into the Market's Position. */
function fill(
  account: PaperAccount,
  state: MarketState,
  order: MarketOrder,
  rules: FillRules,
  closing: Closing = UNTIMED,
): Filled {
  const { market, side, size } = order
  const withExits = order.takeProfit != null || order.stopLoss != null
  const data = readMarket(state, market)
  if ('usd' in size && size.usd < MIN_ORDER) return refused('An Order must be at least $10.')
  const notReady = bookRefusal(state, market)
  if (notReady) return refused(notReady)
  if (withExits) {
    const twice = twiceMid(state, market)
    const why = twice === null ? null : badExits(positionSideOf(side), order, twice)
    if (why) return refused(why)
  }
  const scale = scaleOf(data.increments!)
  const taken = walk(side === 'buy' ? data.book.asks : data.book.bids, size, scale)
  if (taken.exhausted) return refused('The Book is too thin to fill this size.')
  if (taken.units === 0) return refused('This size is smaller than one size increment.')
  // A size in USD was checked as typed; one in units is checked on what it costs.
  const notional = divide(taken.priceUnits * scale.num, scale.den)
  if (rules.minimum && 'units' in size && notional < BigInt(MIN_ORDER))
    return refused('An Order must be at least $10.')
  return settle(account, order, taken, scale, rules, closing, withExits)
}

/**
 * Nets Fills on one side into the Market's one Position: it opens or adds to it, or reduces it
 * and, when larger, flips it. Refused (not enough balance), nothing changes.
 */
function settle(
  account: PaperAccount,
  order: Omit<MarketOrder, 'size'>,
  taken: Taken,
  scale: Scale,
  { rate }: FillRules,
  { reason, at }: Closing,
  /** A market Order's exits refuse it when it only reduces; a limit Order's are then dropped. */
  exitsMustOpen = false,
): Filled {
  const { market, side } = order
  const notional = Number(divide(taken.priceUnits * scale.num, scale.den))
  const fee = Number(divide(taken.priceUnits * scale.num * rate.per, scale.den * rate.of))
  const held = account.positions[market]
  const sameSide = !held || (held.side === 'long') === (side === 'buy')
  const closingUnits = sameSide ? 0 : Math.min(held.size, taken.units)
  const closePriceUnits =
    closingUnits === taken.units ? taken.priceUnits : priceUnitsOfFirst(taken.fills, closingUnits)
  const closeNotional =
    closingUnits === taken.units ? notional : Number(divide(closePriceUnits * scale.num, scale.den))
  const closeFee =
    closingUnits === taken.units
      ? fee
      : Number(divide(closePriceUnits * scale.num * rate.per, scale.den * rate.of))
  const openNotional = notional - closeNotional
  const opening = taken.units - closingUnits
  if (exitsMustOpen && opening === 0)
    return refused('Take-profit and Stop-loss go with an Order that opens or adds to a Position.')

  let balance = account.balance - fee
  let next: Position | undefined = held
  let opened = 0
  let trade: ClosedTrade | null = null
  if (held && closingUnits > 0) {
    const all = closingUnits === held.size
    const heldFees = held.fees ?? 0
    const cost = all ? held.cost : mulDiv(held.cost, closingUnits, held.size)
    const margin = all ? held.margin : mulDiv(held.margin, closingUnits, held.size)
    const entryFees = all ? heldFees : mulDiv(heldFees, closingUnits, held.size)
    const realised = held.side === 'long' ? closeNotional - cost : cost - closeNotional
    // Isolated margin, on every close: what the Position lost past its own margin (a gap past
    // its liquidation price) is not the balance's to pay.
    const back = Math.max(margin + realised - closeFee, 0)
    balance = account.balance - (fee - closeFee) + back
    next = all
      ? undefined
      : {
          ...held,
          size: held.size - closingUnits,
          cost: held.cost - cost,
          margin: held.margin - margin,
          fees: heldFees - entryFees,
        }
    trade = {
      reason,
      market,
      side: held.side,
      size: closingUnits,
      entry: Number(divide(BigInt(cost) * scale.den, BigInt(closingUnits) * scale.num)),
      exit: Number(divide(closePriceUnits, BigInt(closingUnits))),
      fees: entryFees + closeFee,
      pnl: back - margin - entryFees,
      at,
    }
  }
  if (opening > 0) {
    const leverage = next?.leverage ?? order.leverage ?? 1
    const margin = mulDiv(openNotional, 1, leverage)
    opened = margin
    balance -= margin
    if (balance < 0) return refused('This Order needs more than the available balance.')
    next = next
      ? {
          ...next,
          size: next.size + opening,
          cost: next.cost + openNotional,
          margin: next.margin + margin,
          fees: (next.fees ?? 0) + fee - closeFee,
        }
      : {
          side: positionSideOf(side),
          size: opening,
          cost: openNotional,
          margin,
          leverage,
          takeProfit: null,
          stopLoss: null,
          fees: fee - closeFee,
          openedAt: at,
        }
    if (order.takeProfit != null) next.takeProfit = order.takeProfit
    if (order.stopLoss != null) next.stopLoss = order.stopLoss
    const beyond = exitsMustOpen && order.stopLoss != null && stopLossRefusal(next, scale)
    if (beyond) return refused(beyond)
  }
  const returned = balance - account.balance
  account.balance = balance
  if (next) account.positions[market] = next
  else delete account.positions[market]
  if (trade) record(account, trade)
  const result: FilledResult = {
    filled: true,
    market,
    side,
    size: taken.units,
    price: Number(divide(taken.priceUnits, BigInt(taken.units))),
    notional,
    fee,
    levels: taken.fills.length,
  }
  if (trade) result.pnl = trade.pnl
  return { result, pnl: trade?.pnl ?? 0, returned, opened, best: taken.fills[0]!.price }
}

/** Closes the Market's Position at market, walking the Book. */
export function closePosition(
  account: PaperAccount,
  state: MarketState,
  market: MarketId,
  /** Wall time, ms since the epoch, for the History. */
  at = 0,
): OrderResult {
  const held = account.positions[market]
  if (!held) return refuse(`There is no ${market} Position to close.`)
  const order: MarketOrder = { market, side: closingSideOf(held), size: { units: held.size } }
  const { result } = fill(account, state, order, CLOSE, { reason: 'manual', at })
  markEquity(account, state)
  return result
}

/** Adds a closed trade to the History and the Stats. */
function record(account: PaperAccount, trade: ClosedTrade): void {
  const history = [...account.history, trade]
  account.history = history.length > HISTORY_LENGTH ? history.slice(-HISTORY_LENGTH) : history
  const stats = account.stats
  stats.trades += 1
  if (trade.pnl > 0) stats.wins += 1
  stats.best = stats.best === null ? trade.pnl : Math.max(stats.best, trade.pnl)
  stats.worst = stats.worst === null ? trade.pnl : Math.min(stats.worst, trade.pnl)
  stats.realised += trade.pnl
}

/**
 * Equity marked to the Mid price: balance, what resting Orders set aside, and every Position's
 * margin and unrealised P&L. Null while a Market with a Position has no Mid price or a Stale
 * Book, whose prices are not to be trusted (ADR 0007).
 */
function equityAt(account: PaperAccount, state: MarketState): number | null {
  let equity = account.balance
  for (const order of account.orders) equity += order.reserved
  for (const market of MARKETS) {
    const position = account.positions[market]
    if (!position) continue
    const data = readMarket(state, market)
    const twice = twiceMid(state, market)
    if (!data.increments || data.book.stale || twice === null) return null
    equity += position.margin + unrealisedAt(position, twice, scaleOf(data.increments))
  }
  return equity
}

/** Raises the equity peak or deepens the max drawdown, from equity now. */
function markEquity(account: PaperAccount, state: MarketState): void {
  const equity = equityAt(account, state)
  if (equity === null) return
  const stats = account.stats
  if (equity >= stats.peak) stats.peak = equity
  else if (stats.peak > 0) {
    const drawdown = mulDiv(stats.peak - equity, PER_MILLION, stats.peak)
    if (drawdown > stats.maxDrawdown) stats.maxDrawdown = drawdown
  }
}

function hasPositions(account: PaperAccount): boolean {
  for (const market of MARKETS) if (account.positions[market]) return true
  return false
}

/** Why the Market's Book cannot take an Order now, or null when it can. */
function bookRefusal(state: MarketState, market: MarketId): string | null {
  const data = readMarket(state, market)
  if (!data.increments || data.book.seq < 0) return 'The Book has not arrived yet.'
  if (data.book.stale) return 'The Book is Stale: Orders wait until it is rebuilt.'
  return null
}

/** The Mid price in ticks, rounded; null while a side of the Book is empty. */
function midOf(state: MarketState, market: MarketId): number | null {
  const twice = twiceMid(state, market)
  return twice === null ? null : Number(divide(twice, 2n))
}

/** A Position's unrealised P&L with its size valued at the Mid price (twice the Mid, in ticks). */
function unrealisedAt(position: Position, twice: bigint, scale: Scale): number {
  const value = Number(divide(twice * BigInt(position.size) * scale.num, 2n * scale.den))
  return position.side === 'long' ? value - position.cost : position.cost - value
}

function orderValue(order: RestingOrder, state: MarketState): OrderValue {
  const { id, market, side, size, price, placedAt } = order
  const takeProfit = order.takeProfit ?? null
  const stopLoss = order.stopLoss ?? null
  return {
    id,
    market,
    side,
    size,
    price,
    placedAt,
    mid: midOf(state, market),
    takeProfit,
    stopLoss,
  }
}

/**
 * What a resting Order sets aside: the Margin and maker fee of the part that would open or add to
 * a Position now. The part that would reduce one needs nothing; it is settled when it fills.
 */
function reserveFor(
  account: PaperAccount,
  order: LimitOrder,
  units: number,
  price: number,
  scale: Scale,
): number {
  const held = account.positions[order.market]
  const reducing = held && held.side !== positionSideOf(order.side) ? held.size : 0
  const opening = Math.max(0, units - reducing)
  const priceUnits = BigInt(price) * BigInt(opening)
  const leverage = BigInt(held?.leverage ?? order.leverage ?? 1)
  const notional = divide(priceUnits * scale.num, scale.den * leverage)
  const fee = divide(priceUnits * scale.num * MAKER_FEE.per, scale.den * MAKER_FEE.of)
  return Number(notional + fee)
}

/** A limit Order placed on an account: its crossing part filled, and what is left resting. */
interface LimitPlaced {
  result: FilledResult | { filled: false; resting: OrderValue }
  /** What crossed the Book and filled at once as a taker. */
  taken: Walk
  /** Margin the crossing part set aside. */
  opened: number
  resting: RestingOrder | null
  scale: Scale
}

/**
 * Places a limit Order (ADR 0017). One that already crosses the Book fills at once as a taker, up
 * to its price; what is left rests until a Trade prints through its price, or it is cancelled.
 * It is placed whole or not at all: refused, nothing changes.
 */
export function placeLimitOrder(
  account: PaperAccount,
  state: MarketState,
  order: LimitOrder,
  at: number,
): OrderResult {
  const copy = structuredClone(account)
  const placed = placeLimit(copy, state, order, at)
  if (!('taken' in placed)) return placed
  if (order.stopLoss != null) {
    const whole = fillRest(structuredClone(copy), order, placed)
    if ('reason' in whole) return whole
  }
  Object.assign(account, copy)
  return placed.result
}

/** Places a limit Order on this account, changing it even when refused part way: give it a copy. */
function placeLimit(
  account: PaperAccount,
  state: MarketState,
  order: LimitOrder,
  at: number,
): LimitPlaced | Refusal {
  const { market, side, size, price } = order
  const { leverage = 1 } = order
  const badLeverage = leverageRefusal(order)
  if (badLeverage) return badLeverage
  if (!Number.isSafeInteger(price) || price <= 0) return refuse('A limit price must be above zero.')
  if ('usd' in size && size.usd < MIN_ORDER) return refuse('An Order must be at least $10.')
  const notReady = bookRefusal(state, market)
  if (notReady) return refuse(notReady)
  const data = readMarket(state, market)
  if (order.takeProfit != null || order.stopLoss != null) {
    const twice = twiceMid(state, market)
    const why = twice === null ? null : badExits(positionSideOf(side), order, twice)
    if (why) return refuse(why)
  }
  const scale = scaleOf(data.increments!)
  // A USD size buys at the price it trades at: a limit priced through the Book fills there.
  const best = (side === 'buy' ? data.book.asks : data.book.bids).prices.at(-1)
  const through = best !== undefined && (side === 'buy' ? best < price : best > price)
  const sizedAt = through ? best : price
  const units =
    'usd' in size
      ? Number((BigInt(size.usd) * scale.den) / (BigInt(sizedAt) * scale.num))
      : size.units
  if (units <= 0) return refuse('This size is smaller than one size increment.')
  if ('units' in size) {
    const notional = divide(BigInt(price) * BigInt(units) * scale.num, scale.den)
    if (notional < BigInt(MIN_ORDER)) return refuse('An Order must be at least $10.')
  }

  const book = side === 'buy' ? data.book.asks : data.book.bids
  const taken = walk(book, { units }, scale, { side, price })
  let result: FilledResult | null = null
  let opened = 0
  if (taken.units > 0) {
    const settled = settle(account, order, taken, scale, ORDER, { reason: 'manual', at })
    if (!settled.result.filled) return settled.result as Refusal
    result = settled.result
    opened = settled.opened
    markEquity(account, state)
  }
  const left = units - taken.units
  if (left === 0) return { result: result!, taken, opened, resting: null, scale }
  if (account.orders.length >= MAX_ORDERS) {
    const full = `At most ${MAX_ORDERS} Orders can rest at once.`
    if (!result) return refuse(full)
    return { result: { ...result, unrested: full }, taken, opened, resting: null, scale }
  }
  // Set aside after the crossing part settled: it may have filled better, and cost more, than
  // the limit price.
  const reserved = reserveFor(account, order, left, price, scale)
  if (reserved > account.balance) return refuse('This Order needs more than the available balance.')
  const resting: RestingOrder = {
    id: account.nextOrderId++,
    market,
    side,
    leverage,
    size: left,
    price,
    placedAt: at,
    takeProfit: order.takeProfit ?? null,
    stopLoss: order.stopLoss ?? null,
    reserved,
  }
  account.balance -= reserved
  account.orders.push(resting)
  const shown = orderValue(resting, state)
  return {
    result: result ? { ...result, resting: shown } : { filled: false, resting: shown },
    taken,
    opened,
    resting,
    scale,
  }
}

/**
 * Fills a placed limit Order's resting part at its price, as maker, on this account (a copy):
 * what that adds, or why the Position it leaves could not keep the Order's Stop-loss.
 */
function fillRest(
  account: PaperAccount,
  order: LimitOrder,
  { resting, scale }: LimitPlaced,
): { opened: number; fee: number } | Refusal {
  let opened = 0
  let fee = 0
  const rest = resting && account.orders.find((o) => o.id === resting.id)
  if (rest) {
    account.balance += rest.reserved
    account.orders.splice(account.orders.indexOf(rest), 1)
    const taken = atOnePrice(rest.price, rest.size)
    const settled = settle(account, rest, taken, scale, MAKER, UNTIMED)
    if (!settled.result.filled) return settled.result as Refusal
    opened = settled.opened
    fee = settled.result.fee
  }
  const position = account.positions[order.market]
  const why = order.stopLoss != null && position ? stopLossRefusal(position, scale) : null
  return why ? refuse(why) : { opened, fee }
}

/** Cancels a resting Order, returning what it set aside to the balance. */
export function cancelOrder(account: PaperAccount, state: MarketState, id: number): OrderResult {
  const index = account.orders.findIndex((order) => order.id === id)
  if (index < 0) return refuse('That Order is no longer open.')
  const [order] = account.orders.splice(index, 1)
  account.balance += order!.reserved
  return { filled: false, cancelled: orderValue(order!, state) }
}

/** Best bid plus best ask: twice the Mid price, in ticks; null while a side is empty. */
function twiceMid(state: MarketState, market: MarketId): bigint | null {
  const { book } = readMarket(state, market)
  const bid = book.bids.prices.at(-1)
  const ask = book.asks.prices.at(-1)
  return bid === undefined || ask === undefined ? null : BigInt(bid + ask)
}

/** Why a Take-profit or Stop-loss cannot be set on a Position of this side now, or null. */
function badExits(
  side: PositionSide,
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
 * Breakeven (GLOSSARY): the price whose notional, less the taker fee to close, pays back the cost
 * and the fees to open: (cost + fees) ÷ (1 − 0.05%) for a long, (cost − fees) ÷ (1 + 0.05%) for a
 * short. Rounded to the tick on the gaining side, so a close there never nets under $0.
 */
function breakevenPrice(position: Position, scale: Scale): number | null {
  const long = position.side === 'long'
  const fees = position.fees ?? 0
  const money = BigInt(long ? position.cost + fees : position.cost - fees)
  if (money <= 0n) return null
  const top = money * scale.den * TAKER_FEE.of
  const bottom =
    BigInt(position.size) *
    scale.num *
    (long ? TAKER_FEE.of - TAKER_FEE.per : TAKER_FEE.of + TAKER_FEE.per)
  const floor = top / bottom
  const ticks = !long || top % bottom === 0n ? floor : floor + 1n
  return ticks > 0n ? Number(ticks) : null
}

/**
 * Why the Position's Stop-loss lies at or beyond its liquidation price, or null: Liquidation
 * would always come first, so such a Stop-loss could never fill.
 */
function stopLossRefusal(position: Position, scale: Scale): string | null {
  const { stopLoss, side } = position
  const liquidation = liquidationPrice(position, scale)
  if (stopLoss == null || liquidation === null) return null
  const long = side === 'long'
  if (long ? stopLoss > liquidation : stopLoss < liquidation) return null
  return `A ${side}'s Stop-loss must be ${long ? 'above' : 'below'} its liquidation price.`
}

/**
 * Sets or clears the Market's Take-profit and Stop-loss: a Take-profit on the side the Position
 * gains, a Stop-loss on the side it loses, each judged against the Mid price.
 */
export function setExits(account: PaperAccount, state: MarketState, exits: Exits): ExitsResult {
  const held = account.positions[exits.market]
  if (!held) return { set: false, reason: `There is no ${exits.market} Position.` }
  const twice = twiceMid(state, exits.market)
  if (twice === null && (exits.takeProfit !== null || exits.stopLoss !== null))
    return { set: false, reason: 'The Book has not arrived yet.' }
  const { increments } = readMarket(state, exits.market)
  const why =
    (twice === null ? null : badExits(held.side, exits, twice)) ??
    (increments
      ? stopLossRefusal({ ...held, stopLoss: exits.stopLoss }, scaleOf(increments))
      : null)
  if (why) return { set: false, reason: why }
  held.takeProfit = exits.takeProfit
  held.stopLoss = exits.stopLoss
  return { set: true }
}

/** Which exit a Trade at this price reaches, the Stop-loss first should one Trade reach both. */
function exitReached(position: Position, price: number): 'take-profit' | 'stop-loss' | null {
  const long = position.side === 'long'
  // A Position saved before exits existed has neither field.
  const tp = position.takeProfit ?? null
  const sl = position.stopLoss ?? null
  if (sl !== null && (long ? price <= sl : price >= sl)) return 'stop-loss'
  if (tp !== null && (long ? price >= tp : price <= tp)) return 'take-profit'
  return null
}

/**
 * Whether margin left (margin plus unrealised P&L at the Mid price) is below 0.5% of the size at
 * the Mid price, worked out exactly: every amount is scaled by 2 × den × 1000.
 */
function belowMaintenance(position: Position, twice: bigint, scale: Scale): boolean {
  const value = twice * BigInt(position.size) * scale.num
  const cost = 2n * BigInt(position.cost) * scale.den
  const pnl = position.side === 'long' ? value - cost : cost - value
  const left = (2n * BigInt(position.margin) * scale.den + pnl) * MAINTENANCE.of
  return left < value * MAINTENANCE.per
}

/**
 * The Mid price in ticks where margin left meets maintenance: (cost ∓ margin) ÷ (size × (1 ∓ 0.5%)).
 * Rounded towards the entry, so a Mid price at the tick shown liquidates.
 */
function liquidationPrice(position: Position, scale: Scale): number | null {
  const long = position.side === 'long'
  const money = BigInt(long ? position.cost - position.margin : position.cost + position.margin)
  if (money <= 0n) return null
  const top = money * scale.den * MAINTENANCE.of
  const bottom =
    BigInt(position.size) *
    scale.num *
    (long ? MAINTENANCE.of - MAINTENANCE.per : MAINTENANCE.of + MAINTENANCE.per)
  const floor = top / bottom
  const ticks = long ? floor : top % bottom === 0n ? floor : floor + 1n
  return ticks > 0n ? Number(ticks) : null
}

/** A resting Order a Trade printed through, filled whole at its price as maker (ADR 0017). */
export interface LimitFill extends FilledResult {
  reason: 'limit'
  order: number
}

/** What the account did by itself on a market event, for the History tab and announcements. */
export type AccountEvent = Closed | LimitFill

/**
 * A live market event reaching the account (ADR 0017). A Trade that prints through a resting
 * Order's price (strictly better) fills the whole Order at that price, as maker, and checks the
 * Take-profit and Stop-loss at the Trade's price (Trades, not the Mid price). A Book change checks
 * its Market's Position for Liquidation at the Mid price. An exit or Liquidation closes the
 * Position by walking the Book. Nothing happens while the Book is Stale (ADR 0007); a close the
 * Book is too thin for waits: a Liquidation for the next Book change, an exit for the next Trade.
 */
export function applyMarketEvent(
  account: PaperAccount,
  state: MarketState,
  event: MarketEvent,
): AccountEvent[] {
  if (event.kind !== 'trade' && event.kind !== 'book') return []
  const done: AccountEvent[] = closeOn(account, state, event)
  if (event.kind === 'trade') done.push(...fillThrough(account, state, event))
  // A Book change moves the Mid price, so equity: the Stats' drawdown follows it.
  if (done.length > 0 || (event.kind === 'book' && hasPositions(account)))
    markEquity(account, state)
  return done
}

/** Take-profit and Stop-loss on a Trade, Liquidation on a Book change. */
function closeOn(
  account: PaperAccount,
  state: MarketState,
  event: MarketEvent & { kind: 'trade' | 'book' },
): Closed[] {
  const { market } = event
  const position = account.positions[market]
  const data = readMarket(state, market)
  if (!position || !data.increments || data.book.stale) return []
  let reason: Closed['reason'] | null
  if (event.kind === 'trade') reason = exitReached(position, event.price)
  else {
    const twice = twiceMid(state, market)
    const below = twice !== null && belowMaintenance(position, twice, scaleOf(data.increments))
    reason = below ? 'liquidation' : null
  }
  if (!reason) return []
  const filled = fill(
    account,
    state,
    { market, side: closingSideOf(position), size: { units: position.size } },
    CLOSE,
    { reason, at: event.receivedAt },
  )
  return filled.result.filled ? [closed(reason, market, position.side, filled)] : []
}

function closed(
  reason: Closed['reason'],
  market: MarketId,
  side: PositionSide,
  { result, pnl, returned }: Filled,
): Closed {
  const { size, price, fee } = result as FilledResult
  return { reason, market, side, size, price, fee, pnl, returned }
}

/** The whole size taken at one price, as a Candle's crossing gives it. */
const atOnePrice = (price: number, units: number): Taken => ({
  fills: [{ price, units }],
  priceUnits: BigInt(price) * BigInt(units),
  units,
})

/**
 * Closes the Market's whole Position at one price, without the Book: for catching up from
 * Candles, where a Take-profit, Stop-loss or Liquidation fills at its own price (ADR 0017).
 */
export function closeAt(
  account: PaperAccount,
  market: MarketId,
  reason: Closed['reason'],
  price: number,
  increments: Increments,
  /** Wall time of the close, ms since the epoch, for the History. */
  at = 0,
): Closed | null {
  const position = account.positions[market]
  if (!position) return null
  const taken = atOnePrice(price, position.size)
  const order = { market, side: closingSideOf(position) }
  const filled = settle(account, order, taken, scaleOf(increments), CLOSE, { reason, at })
  return filled.result.filled ? closed(reason, market, position.side, filled) : null
}

/** The Mid price in ticks at which a Position is liquidated; null when none can reach it. */
export const liquidationOf = (position: Position, increments: Increments) =>
  liquidationPrice(position, scaleOf(increments))

/**
 * Fills a resting Order whole at its price, as maker. Null, and it keeps resting, when the
 * Position changed since it was placed and the balance no longer covers it.
 */
export function fillOrderAt(
  account: PaperAccount,
  order: RestingOrder,
  increments: Increments,
  /** Wall time of the Fill, ms since the epoch, for the History should it close anything. */
  at = 0,
): LimitFill | null {
  account.balance += order.reserved
  const taken = atOnePrice(order.price, order.size)
  const settled = settle(account, order, taken, scaleOf(increments), MAKER, {
    reason: 'manual',
    at,
  })
  if (!settled.result.filled) {
    account.balance -= order.reserved
    return null
  }
  account.orders.splice(account.orders.indexOf(order), 1)
  return { ...settled.result, levels: 0, reason: 'limit', order: order.id }
}

function fillThrough(
  account: PaperAccount,
  state: MarketState,
  event: MarketEvent & { kind: 'trade' },
): LimitFill[] {
  if (account.orders.length === 0) return []
  const data = readMarket(state, event.market)
  if (data.book.stale || !data.increments) return []
  const fills: LimitFill[] = []
  for (const order of [...account.orders]) {
    if (order.market !== event.market) continue
    const through = order.side === 'buy' ? event.price < order.price : event.price > order.price
    const filled = through && fillOrderAt(account, order, data.increments, event.receivedAt)
    if (filled) fills.push(filled)
  }
  return fills
}

/** The account as the view shows it, each Position valued at the Mid price (ADR 0017). */
export function valueAccount(account: PaperAccount, state: MarketState): AccountValue {
  const positions: PositionValue[] = []
  let unrealised = 0
  let held = 0
  for (const market of MARKETS) {
    const position = account.positions[market]
    if (!position) continue
    const data = readMarket(state, market)
    const twice = twiceMid(state, market)
    const scale = data.increments ? scaleOf(data.increments) : null
    let pnl = 0
    let mid: number | null = null
    let entry = 0
    let liquidation: number | null = null
    const takeProfit = position.takeProfit ?? null
    const stopLoss = position.stopLoss ?? null
    let atTakeProfit: number | null = null
    let atStopLoss: number | null = null
    let breakeven: number | null = null
    if (scale) {
      breakeven = breakevenPrice(position, scale)
      atTakeProfit = takeProfit === null ? null : pnlAt(position, takeProfit, scale)
      atStopLoss = stopLoss === null ? null : pnlAt(position, stopLoss, scale)
      liquidation = liquidationPrice(position, scale)
      entry = Number(divide(BigInt(position.cost) * scale.den, BigInt(position.size) * scale.num))
      if (twice !== null) {
        mid = Number(divide(twice, 2n))
        pnl = unrealisedAt(position, twice, scale)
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
      cost: position.cost,
      fees: position.fees ?? 0,
      unrealised: pnl,
      liquidation,
      takeProfit,
      stopLoss,
      atTakeProfit,
      atStopLoss,
      breakeven,
      ...(data.book.stale ? { paused: true as const } : {}),
    })
  }
  for (const order of account.orders) held += order.reserved
  const equity = account.balance + held + unrealised
  return {
    balance: account.balance,
    equity,
    unrealised,
    positions,
    orders: account.orders.map((order) => orderValue(order, state)),
    history: account.history,
    stats: { ...account.stats, totalReturn: equity - STARTING_BALANCE },
  }
}

/** What the ticket has typed so far: an Order whose size may still be empty. */
export type Ticket = Omit<MarketOrder, 'size'> & {
  size: MarketOrder['size'] | null
  /** A limit Order's price in ticks, null until one is typed; left out for a market Order. */
  price?: number | null
}

/**
 * The Fill an Order would get now, with what it costs beyond the fee (ADR 0017). A limit Order's
 * is its crossing part's Fill on the Book now and its resting part's at its limit price.
 */
export type Estimate = Extract<OrderResult, { filled: true }> & {
  /** The best price on the side it takes from, in ticks. */
  best: number
  /** Ticks between the best price and the average fill price. */
  slippage: number
  /** Margin the Order sets aside; 0 when it only reduces a Position. */
  margin: number
  /** The liquidation price of the Position it leaves, in ticks; null when none or no Position. */
  liquidation: number | null
  /** A limit Order's units that rest and fill at its price as maker; none for a market Order. */
  rests?: number
  /** The Position it leaves, for working out exits in % or P&L $ (ADR 0019); null when none. */
  position: Held | null
}

export interface TicketEstimate {
  /**
   * The largest Order the free balance allows at the ticket's leverage, margin and fee included,
   * for the 25 / 50 / 75 / 100% buttons: in money and in size units; null while the Book cannot
   * be traded.
   */
  max: { usd: number; units: number } | null
  /** The typed size's Fill, or why placing it would be refused; null while no size is typed. */
  order: Estimate | { filled: false; reason: string } | null
}

/**
 * What the ticket shows for its typed size (ADR 0017): the same walk placing the Order does, on a
 * copy of the account, so the estimate is the Fill it would get on this Book.
 */
export function estimateTicket(
  account: PaperAccount,
  state: MarketState,
  ticket: Ticket,
): TicketEstimate {
  return { max: largestOrder(account, state, ticket), order: estimateOrder(account, state, ticket) }
}

function estimateOrder(
  account: PaperAccount,
  state: MarketState,
  ticket: Ticket,
): TicketEstimate['order'] {
  const { size, price, ...rest } = ticket
  if (!size || price === null) return null
  if (price !== undefined) return estimateLimit(account, state, { ...rest, size, price })
  const order: MarketOrder = { ...rest, size }
  const badLeverage = leverageRefusal(order)
  if (badLeverage) return badLeverage
  // The History plays no part in a Fill: leave it out of the copy.
  const copy = structuredClone({ ...account, history: [] })
  const { result, opened, best } = fill(copy, state, order, ORDER)
  if (!result.filled) return result as Refusal
  return {
    ...result,
    best,
    slippage: Math.abs(result.price - best),
    margin: opened,
    liquidation: liquidationAfter(copy, state, order.market),
    position: heldAfter(copy, order.market),
  }
}

/** The Position an estimated Order leaves on the copy, as exits are worked out from it. */
function heldAfter(account: PaperAccount, market: MarketId): Held | null {
  const position = account.positions[market]
  if (!position) return null
  const { side, size, cost, margin, fees = 0 } = position
  return { side, size, cost, margin, fees }
}

function liquidationAfter(account: PaperAccount, state: MarketState, market: MarketId) {
  const position = account.positions[market]
  const { increments } = readMarket(state, market)
  return position && increments ? liquidationPrice(position, scaleOf(increments)) : null
}

/** A limit Order placed on a copy, its resting part then filled at its price as maker. */
function estimateLimit(
  account: PaperAccount,
  state: MarketState,
  order: LimitOrder,
): Estimate | Refusal {
  const copy = structuredClone({ ...account, history: [] })
  const placed = placeLimit(copy, state, order, 0)
  if (!('taken' in placed)) return placed
  const rested = fillRest(copy, order, placed)
  if ('reason' in rested) return rested
  const { taken, resting, scale, result } = placed
  const rests = resting?.size ?? 0
  const units = taken.units + rests
  const priceUnits = taken.priceUnits + BigInt(order.price) * BigInt(rests)
  const crossed = result.filled ? result : null
  const best = taken.fills[0]?.price ?? order.price
  return {
    filled: true,
    market: order.market,
    side: order.side,
    size: units,
    price: Number(divide(priceUnits, BigInt(units))),
    notional: Number(divide(priceUnits * scale.num, scale.den)),
    fee: (crossed?.fee ?? 0) + rested.fee,
    levels: taken.fills.length,
    best,
    slippage: crossed ? Math.abs(crossed.price - best) : 0,
    margin: placed.opened + rested.opened,
    liquidation: liquidationAfter(copy, state, order.market),
    position: heldAfter(copy, order.market),
    rests,
  }
}

const MONEY_PER_CENT = 10_000n

/** Money rounded down to the cent. */
const downToCent = (money: bigint) =>
  money <= 0n ? 0 : Number((money / MONEY_PER_CENT) * MONEY_PER_CENT)

/** One side of the Book with its best `units` already taken, as the reducing part of an Order takes them. */
function bookAfter(side: BookSide, units: number): BookSide {
  const prices = [...side.prices]
  const sizes = new Map(side.sizes)
  let left = units
  while (left > 0 && prices.length > 0) {
    const price = prices.at(-1)!
    const resting = sizes.get(price)!
    if (resting > left) {
      sizes.set(price, resting - left)
      break
    }
    left -= resting
    prices.pop()
  }
  return { ...side, prices, sizes }
}

/**
 * The largest Order the ticket's side allows: all of an opposite Position, which reducing needs
 * no margin for, and what the free balance opens beyond it at the ticket's leverage, margin and
 * taker fee included. A limit Order's size is worked out at its limit price.
 */
function largestOrder(
  account: PaperAccount,
  state: MarketState,
  { market, side, leverage = 1, price }: Ticket,
): TicketEstimate['max'] {
  const data = readMarket(state, market)
  if (bookRefusal(state, market) || leverageRefusal({ leverage })) return null
  const book = side === 'buy' ? data.book.asks : data.book.bids
  if (book.prices.length === 0) return null
  const scale = scaleOf(data.increments!)
  const held = account.positions[market]
  const reducible = held && held.side !== positionSideOf(side) ? held.size : 0
  // notional ÷ leverage + fee ≤ balance, a millionth under for rounding, down to the cent.
  const lev = BigInt(leverage)
  const opening = downToCent(
    (BigInt(account.balance) * lev * TAKER_FEE.of) / (TAKER_FEE.of + TAKER_FEE.per * lev) - 1n,
  )
  if (price != null) {
    if (!Number.isSafeInteger(price) || price <= 0) return null
    const each = BigInt(price) * scale.num
    const reduceUsd = (BigInt(reducible) * each) / scale.den
    const units = reducible + Number((BigInt(opening) * scale.den) / each)
    return { usd: downToCent(reduceUsd) + opening, units }
  }
  if (reducible === 0) return { usd: opening, units: walk(book, { usd: opening }, scale).units }
  const reduced = walk(book, { units: reducible }, scale)
  const opened = walk(bookAfter(book, reduced.units), { usd: opening }, scale)
  const reduceUsd = (reduced.priceUnits * scale.num) / scale.den
  return { usd: downToCent(reduceUsd) + opening, units: reduced.units + opened.units }
}
