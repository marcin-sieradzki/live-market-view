import type { Increments, MarketEvent, MarketId } from './events.ts'
import { fromUnits } from './units.ts'

/**
 * Writes market events back as the one raw Feed message they could have come from, so Stress mode
 * plays a Recording through the real adapter, parsing included (ADR 0008). The events are all
 * Trades (`market_trades`) or all Book changes (`l2_data`); `readMessage` reads the text back as
 * the same events.
 */
export function encodeMessage(
  seq: number,
  events: readonly MarketEvent[],
  increments: Record<MarketId, Increments>,
): string {
  const first = events[0]
  if (first?.kind === 'trade') {
    const trades = []
    for (const event of events) {
      if (event.kind !== 'trade') continue
      const inc = increments[event.market]
      trades.push({
        product_id: event.market,
        trade_id: String(event.tradeId),
        price: fromUnits(event.price, inc.price),
        size: fromUnits(event.size, inc.size),
        time: new Date(event.time).toISOString(),
        side: event.side === 'buy' ? 'BUY' : 'SELL',
      })
    }
    const timestamp = new Date(first.time).toISOString()
    return JSON.stringify({
      channel: 'market_trades',
      timestamp,
      sequence_num: seq,
      events: [{ type: 'update', trades }],
    })
  }
  const out = []
  for (const event of events) {
    if (event.kind !== 'book') continue
    const inc = increments[event.market]
    const updates = []
    const at = new Date(event.receivedAt).toISOString()
    for (const [side, pairs] of [
      ['bid', event.bids],
      ['offer', event.asks],
    ] as const) {
      for (let i = 0; i < pairs.length; i += 2) {
        updates.push({
          side,
          event_time: at,
          price_level: fromUnits(pairs[i]!, inc.price),
          new_quantity: fromUnits(pairs[i + 1]!, inc.size),
        })
      }
    }
    out.push({ type: event.snapshot ? 'snapshot' : 'update', product_id: event.market, updates })
  }
  return JSON.stringify({ channel: 'l2_data', sequence_num: seq, events: out })
}
