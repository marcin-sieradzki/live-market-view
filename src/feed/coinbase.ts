import { isMarketId, type Increments, type MarketEvent, type MarketId } from './events.ts'
import { unitsOf } from './units.ts'

interface RawTrade {
  product_id: string
  trade_id: string
  price: string
  size: string
  time: string
  side: string
}

interface RawLevel {
  side: string
  price_level: string
  new_quantity: string
}

interface RawTicker {
  product_id: string
  price: string
  volume_24_h: string
  price_percent_chg_24_h: string
  best_bid: string
  best_ask: string
}

interface RawMessage {
  channel: string
  sequence_num: number
  events: {
    type?: string
    product_id?: string
    updates?: RawLevel[]
    trades?: RawTrade[]
    tickers?: RawTicker[]
    heartbeat_counter?: number
  }[]
}

type TradeEvent = Extract<MarketEvent, { kind: 'trade' }>

/** The microseconds within its millisecond of an ISO time; `Date.parse` keeps only the ms. */
function microsWithinMs(time: string): number {
  const dot = time.indexOf('.')
  if (dot === -1) return 0
  let end = dot + 1
  while (end < time.length && time.charCodeAt(end) >= 48 && time.charCodeAt(end) <= 57) end += 1
  return Number(time.slice(dot + 4, Math.min(end, dot + 7)).padEnd(3, '0'))
}

/**
 * Exchange time to the microsecond, then trade id. Coinbase lists a message's Trades newest first,
 * often several in one ms; market state takes each id once, in rising order, so an older sibling
 * left after a newer one would be dropped.
 */
function byExchangeOrder(
  a: { trade: TradeEvent; micros: number },
  b: { trade: TradeEvent; micros: number },
): number {
  return a.trade.time - b.trade.time || a.micros - b.micros || a.trade.tradeId - b.trade.tradeId
}

/** One raw Feed message as market events; a message's Trades come out oldest first. */
export function parseMessage(
  raw: string,
  receivedAt: number,
  increments: Record<MarketId, Increments>,
): MarketEvent[] {
  return readMessage(raw, receivedAt, increments).events
}

/** One raw Feed message: its sequence number, which every message has, and its market events. */
export function readMessage(
  raw: string,
  receivedAt: number,
  increments: Record<MarketId, Increments>,
): { seq: number; events: MarketEvent[] } {
  const message = JSON.parse(raw) as RawMessage
  const seq = message.sequence_num
  const out: MarketEvent[] = []
  if (message.channel === 'market_trades') {
    const trades: { trade: TradeEvent; micros: number }[] = []
    for (const event of message.events) {
      for (const trade of event.trades ?? []) {
        if (!isMarketId(trade.product_id)) continue
        const market = trade.product_id
        trades.push({
          micros: microsWithinMs(trade.time),
          trade: {
            kind: 'trade',
            seq,
            receivedAt,
            market,
            tradeId: Number(trade.trade_id),
            price: unitsOf(increments[market].price)(trade.price),
            size: unitsOf(increments[market].size)(trade.size),
            side: trade.side === 'BUY' ? 'buy' : 'sell',
            time: Date.parse(trade.time),
          },
        })
      }
    }
    trades.sort(byExchangeOrder)
    for (const { trade } of trades) out.push(trade)
  }
  if (message.channel === 'l2_data') {
    for (const event of message.events) {
      if (!isMarketId(event.product_id)) continue
      const market = event.product_id
      const price = unitsOf(increments[market].price)
      const size = unitsOf(increments[market].size)
      const bids: number[] = []
      const asks: number[] = []
      // A BTC-USD snapshot holds about 36,000 Levels: one pass, no intermediate objects.
      for (const level of event.updates ?? []) {
        const side = level.side === 'bid' ? bids : asks
        side.push(price(level.price_level), size(level.new_quantity))
      }
      out.push({
        kind: 'book',
        seq,
        receivedAt,
        market,
        snapshot: event.type === 'snapshot',
        bids,
        asks,
      })
    }
  }
  if (message.channel === 'ticker') {
    for (const event of message.events) {
      for (const ticker of event.tickers ?? []) {
        if (!isMarketId(ticker.product_id)) continue
        const market = ticker.product_id
        const price = unitsOf(increments[market].price)
        out.push({
          kind: 'ticker',
          seq,
          receivedAt,
          market,
          price: price(ticker.price),
          change: Math.round(Number(ticker.price_percent_chg_24_h) * 100) || 0,
          volume: unitsOf(increments[market].size)(ticker.volume_24_h),
          bid: price(ticker.best_bid),
          ask: price(ticker.best_ask),
        })
      }
    }
  }
  if (message.channel === 'heartbeats') {
    for (const event of message.events) {
      out.push({ kind: 'heartbeat', seq, receivedAt, counter: event.heartbeat_counter ?? 0 })
    }
  }
  return { seq, events: out }
}
