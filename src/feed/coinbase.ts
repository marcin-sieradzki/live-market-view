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

interface RawMessage {
  channel: string
  sequence_num: number
  events: { trades?: RawTrade[]; heartbeat_counter?: number }[]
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
  if (message.channel === 'heartbeats') {
    for (const event of message.events) {
      out.push({ kind: 'heartbeat', seq, receivedAt, counter: event.heartbeat_counter ?? 0 })
    }
  }
  return out
}
