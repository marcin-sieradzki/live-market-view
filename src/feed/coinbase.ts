import { isMarketId, type Increments, type MarketEvent, type MarketId } from './events.ts'
import { toUnits } from './units.ts'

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

interface RawMessage {
  channel: string
  sequence_num: number
  events: {
    type?: string
    product_id?: string
    updates?: RawLevel[]
    trades?: RawTrade[]
    heartbeat_counter?: number
  }[]
}

function byExchangeTime(a: MarketEvent, b: MarketEvent): number {
  return a.kind === 'trade' && b.kind === 'trade' ? a.time - b.time : 0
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
    for (const event of message.events) {
      for (const trade of event.trades ?? []) {
        if (!isMarketId(trade.product_id)) continue
        const market = trade.product_id
        out.push({
          kind: 'trade',
          seq,
          receivedAt,
          market,
          tradeId: trade.trade_id,
          price: toUnits(trade.price, increments[market].price),
          size: toUnits(trade.size, increments[market].size),
          side: trade.side === 'BUY' ? 'buy' : 'sell',
          time: Date.parse(trade.time),
        })
      }
    }
    out.sort(byExchangeTime)
  }
  if (message.channel === 'l2_data') {
    for (const event of message.events) {
      if (!isMarketId(event.product_id)) continue
      const market = event.product_id
      const { price, size } = increments[market]
      const bids: number[] = []
      const asks: number[] = []
      // A BTC-USD snapshot holds about 36,000 Levels: one pass, no intermediate objects.
      for (const level of event.updates ?? []) {
        const side = level.side === 'bid' ? bids : asks
        side.push(toUnits(level.price_level, price), toUnits(level.new_quantity, size))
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
  if (message.channel === 'heartbeats') {
    for (const event of message.events) {
      out.push({ kind: 'heartbeat', seq, receivedAt, counter: event.heartbeat_counter ?? 0 })
    }
  }
  return { seq, events: out }
}
