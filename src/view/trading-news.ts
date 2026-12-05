import {
  baseOf,
  type AccountEvent,
  type FilledResult,
  type Increments,
  type MarketId,
  type News,
  type PaperCommand,
  type PaperResult,
} from '../session/protocol.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import { formatMoney } from './money.ts'

/** What a toast shows and the live region says about something the Paper account did. */
export interface Told {
  title: string
  body: string
  /** The colour of the toast's dot: a design D token. */
  tone: 'up' | 'down' | 'warn'
  /**
   * The polite announcement (an addition to ADR 0014): what happened and the money it made or
   * lost, never a price. It names the Market, which may not be the one on screen (ADR 0018).
   */
  said: string
  /** The Market it happened in, for the toast's Show action (ADR 0018). */
  market?: MarketId
}

const TITLE = {
  'take-profit': 'Take-profit hit',
  'stop-loss': 'Stop-loss hit',
  liquidation: 'Liquidated',
} as const
const TONE = { 'take-profit': 'up', 'stop-loss': 'down', liquidation: 'warn' } as const

/** The verb in lower case, the Market's base (BTC) kept as it is. */
const lower = (text: string) => text[0]!.toLowerCase() + text.slice(1)

const sizeText = (units: number, market: MarketId, steps: Increments) =>
  `${formatUnitsTo(units, steps.size, 5)} ${baseOf(market)}`

/** "Bought 0.01 BTC" and, with increments, " at 96,890.00". */
function fillText(fill: FilledResult, steps: Increments | null): { did: string; at: string } {
  const verb = fill.side === 'buy' ? 'Bought' : 'Sold'
  if (!steps) return { did: `${verb} for ${formatMoney(fill.notional)}`, at: '' }
  return {
    did: `${verb} ${sizeText(fill.size, fill.market, steps)}`,
    at: ` at ${formatUnits(fill.price, steps.price)}`,
  }
}

/** A Take-profit, Stop-loss, Liquidation or resting Order's Fill the worker reported. */
export function describeNews(event: AccountEvent, steps: Increments | null): Told {
  if (event.reason === 'limit') {
    const { did, at } = fillText(event, steps)
    const pnl = event.pnl === undefined ? '' : `, P&L ${formatMoney(event.pnl, true)}`
    return {
      title: 'Limit Order filled',
      body: `${did}${at}${pnl}, fee ${formatMoney(event.fee)}`,
      tone: event.side === 'buy' ? 'up' : 'down',
      said: `Limit Order filled on ${event.market}: ${lower(did)}${pnl}.`,
      market: event.market,
    }
  }
  const title = TITLE[event.reason]
  const side = event.side === 'long' ? 'Long' : 'Short'
  const what = steps
    ? `${side} ${sizeText(event.size, event.market, steps)} closed at ${formatUnits(event.price, steps.price)}`
    : `${side} closed`
  // After both fees, as the History shows the same close.
  const pnl = formatMoney(event.pnl, true)
  const outcome =
    event.reason === 'liquidation'
      ? `${formatMoney(event.returned)} of its margin returned`
      : `P&L ${pnl}`
  return {
    title,
    body: `${what}, P&L ${pnl}, fee ${formatMoney(event.fee)}`,
    tone: TONE[event.reason],
    said: `${title}: ${event.market} ${event.side} closed, ${outcome}.`,
    market: event.market,
  }
}

/** What the live region says once a Position's exits were saved: which are set, never a price. */
export function describeExits(command: PaperCommand & { do: 'exits' }): string {
  const { market, takeProfit, stopLoss } = command
  if (takeProfit === null && stopLoss === null)
    return `${market} Take-profit and Stop-loss removed.`
  if (takeProfit !== null && stopLoss !== null) return `${market} Take-profit and Stop-loss set.`
  return takeProfit !== null
    ? `${market} Take-profit set, no Stop-loss.`
    : `${market} Stop-loss set, no Take-profit.`
}

/**
 * The worker's answer to a command from the ticket or the Positions tab, when it filled: an
 * Order or a close. Null for anything else (a refusal, a resting Order, a cancel, exits set),
 * which the panel that asked shows itself.
 */
export function describeReply(
  command: PaperCommand,
  result: PaperResult,
  steps: Increments | null,
): Told | null {
  if (!('filled' in result) || !result.filled || command.do === 'exits') return null
  const { did, at } = fillText(result, steps)
  const levels = result.levels === 1 ? '1 Level' : `${result.levels} Levels`
  const closed = command.do === 'close'
  // What it closed, after fees, as the History shows it.
  const pnl = result.pnl === undefined ? '' : `, P&L ${formatMoney(result.pnl, true)}`
  return {
    title: closed ? 'Position closed' : 'Order filled',
    body: `${did}${at}${steps ? ` across ${levels}` : ''}${pnl}, fee ${formatMoney(result.fee)}`,
    tone: result.side === 'buy' ? 'up' : 'down',
    said: closed
      ? `${result.market} Position closed: ${lower(did)}${pnl}.`
      : `Order filled: ${lower(did)}${pnl}.`,
  }
}

/**
 * Everything caught up from the time the tab was closed, as one toast and one announcement
 * rather than one each: what happened on which Market, and the money it made or lost.
 */
export function describeAway(
  events: readonly News[],
  stepsFor: (market: MarketId) => Increments | null,
): Told {
  const shown: string[] = []
  const said: string[] = []
  let tone: Told['tone'] = 'up'
  for (const event of events) {
    if (event.reason === 'incomplete') {
      const text = `Catch-up is incomplete on ${event.markets.join(' and ')}: the Exchange did not give every Candle. It will try again on the next load.`
      shown.push(text)
      said.push(text)
      tone = 'warn'
      continue
    }
    const what = event.reason === 'limit' ? 'Limit Order filled' : TITLE[event.reason]
    const steps = stepsFor(event.market)
    const at = steps ? ` at ${formatUnits(event.price, steps.price)}` : ''
    const pnl = event.pnl === undefined ? '' : `, P&L ${formatMoney(event.pnl, true)}`
    shown.push(`${what} on ${event.market}${at}${pnl}.`)
    said.push(`${what} on ${event.market}${pnl}.`)
    if (event.reason === 'liquidation') tone = 'warn'
    else if (event.reason === 'stop-loss' && tone === 'up') tone = 'down'
  }
  return {
    title: 'While you were away',
    body: shown.join(' '),
    tone,
    said: `While you were away: ${said.join(' ')}`,
  }
}
