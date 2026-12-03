import type { Candle, Increments, MarketId } from '../feed/events.ts'
import {
  closeAt,
  fillOrderAt,
  liquidationOf,
  type AccountEvent,
  type Closed,
  type PaperAccount,
  type RestingOrder,
} from './paper-account.ts'

const MINUTE = 60_000

/** One Market's 1-minute Candles since the save, oldest first, and its increments. */
export interface CandleHistory {
  increments: Increments
  candles: Candle[]
}

/** Something the account did while the tab was closed, and the start of the Candle it was in. */
export type CaughtUp = AccountEvent & { at: number }

interface Trigger {
  /** Ticks: where the price path reaches it, and the price it fills at. */
  price: number
  /** Ties go to the lower rank: losses first, then resting Orders, then a Take-profit. */
  rank: number
  fire(): AccountEvent | null
  /** A resting Order that could not fill, so it is not tried again in this Candle. */
  order?: RestingOrder
}

/**
 * Catches the Paper account up on the time the tab was closed (ADR 0017), from each Market's
 * 1-minute Candles from the one the save fell in. That Candle's whole range is used, though only
 * the part after the save is unknown: a Position's exits it reached before the save would have
 * closed it live, and an Order placed or Position opened during it is left to the next Candle. A Candle's price is taken to move from the
 * last close to its open, then open, low, high, close when it closed up, and open, high, low,
 * close when it closed down. Along that path a Stop-loss,
 * Take-profit, liquidation price or resting limit price is filled at its own price where the path
 * crosses it (a limit only when the price goes strictly through it, as a Trade must). When one
 * Candle crossed a Position's Take-profit and its Stop-loss or liquidation price, the loss counts.
 */
export function catchUp(
  account: PaperAccount,
  history: Partial<Record<MarketId, CandleHistory>>,
  since: number,
): CaughtUp[] {
  const steps: { market: MarketId; increments: Increments; candle: Candle; from: number }[] = []
  for (const [market, { increments, candles }] of Object.entries(history) as [
    MarketId,
    CandleHistory,
  ][]) {
    let from: number | null = null
    for (const candle of candles) {
      // The Candle the save fell in counts: the price may have reached a trigger after the save.
      if (candle.start + MINUTE <= since) continue
      steps.push({ market, increments, candle, from: from ?? candle.open })
      from = candle.close
    }
  }
  // Minute by minute across Markets, since they share the balance.
  steps.sort((a, b) => a.candle.start - b.candle.start)

  const out: CaughtUp[] = []
  for (const { market, increments, candle, from } of steps) {
    const { open, high, low, close } = candle
    const path = close >= open ? [from, open, low, high, close] : [from, open, high, low, close]
    const stuck = new Set<RestingOrder>()
    for (let i = 1; i < path.length; i += 1) {
      let at = path[i - 1]!
      const to = path[i]!
      if (to === at) continue
      const down = to < at
      for (;;) {
        const next = nextTrigger(account, { market, increments, candle, down, at, to, stuck })
        if (!next) break
        const happened = next.fire()
        if (happened) out.push({ ...happened, at: candle.start })
        else if (next.order) stuck.add(next.order)
        at = down ? Math.min(at, next.price) : Math.max(at, next.price)
      }
    }
  }
  return out
}

/** The first price the path from `at` to `to` reaches, of all the account's in this Market. */
/** One move along a Candle's price path, from `at` to `to`. */
interface Move {
  market: MarketId
  increments: Increments
  candle: Candle
  down: boolean
  at: number
  to: number
  /** Resting Orders that could not fill in this Candle. */
  stuck: Set<RestingOrder>
}

function nextTrigger(
  account: PaperAccount,
  { market, increments, candle, down, at, to, stuck }: Move,
): Trigger | null {
  const triggers: Trigger[] = []
  // Reached by a move down to `to` (at or below `price`), or up to it (at or above).
  const reached = (price: number, goingDown: boolean) =>
    down === goingDown && (down ? to <= price : to >= price)
  // A Candle acts only on what was there when it started: what was opened or placed during it
  // (the save's own minute, or live after an earlier catch-up stopped short) may have come after
  // its low or high.
  const position = account.positions[market]
  if (position && (position.openedAt ?? 0) <= candle.start) {
    const long = position.side === 'long'
    const close = (reason: Closed['reason'], price: number) => () =>
      closeAt(account, market, reason, price, increments, candle.start)
    const sl = position.stopLoss ?? null
    const tp = position.takeProfit ?? null
    const liquidation = liquidationOf(position, increments)
    const crossed = (price: number | null) =>
      price !== null && (long ? candle.low <= price : candle.high >= price)
    if (sl !== null && reached(sl, long))
      triggers.push({ price: sl, rank: 0, fire: close('stop-loss', sl) })
    if (liquidation !== null && reached(liquidation, long))
      triggers.push({ price: liquidation, rank: 0, fire: close('liquidation', liquidation) })
    if (tp !== null && reached(tp, !long) && !crossed(sl) && !crossed(liquidation))
      triggers.push({ price: tp, rank: 2, fire: close('take-profit', tp) })
  }
  for (const order of account.orders) {
    if (order.market !== market || stuck.has(order) || order.placedAt > candle.start) continue
    const buy = order.side === 'buy'
    // Strictly through: a buy fills on a price below its own, a sell above.
    if (down !== buy || (buy ? to >= order.price : to <= order.price)) continue
    triggers.push({
      price: order.price,
      rank: 1,
      order,
      fire: () => fillOrderAt(account, order, increments, candle.start),
    })
  }
  // Nearest along the path first; one the price is already past is reached at once.
  const distance = (t: Trigger) => Math.max(0, down ? at - t.price : t.price - at)
  let best: Trigger | null = null
  for (const t of triggers) {
    if (
      !best ||
      distance(t) < distance(best) ||
      (distance(t) === distance(best) && t.rank < best.rank)
    )
      best = t
  }
  return best
}
