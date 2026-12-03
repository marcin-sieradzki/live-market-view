import { describe, expect, it } from 'vitest'
import samples from '../../fixtures/coinbase-samples.ndjson?raw'
import { parseMessage } from './coinbase.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'

const lines = samples.trim().split('\n')

function parseLine(line: string) {
  const [receivedAt, message] = line.split('\t') as [string, string]
  return parseMessage(message, Number(receivedAt), FALLBACK_INCREMENTS)
}

describe('the Coinbase feed adapter', () => {
  it('turns a market_trades message into Trades with integer prices and sizes', () => {
    expect(parseLine(lines[2]!)).toEqual([
      {
        kind: 'trade',
        seq: 17,
        receivedAt: 1796280487400,
        market: 'BTC-USD',
        tradeId: '1155430937',
        price: 5695785,
        size: 701921,
        side: 'sell',
        time: Date.UTC(2026, 11, 3, 6, 48, 6, 637),
      },
    ])
  })

  it('reads a heartbeat with its sequence number, so a later Gap check can count it', () => {
    expect(parseLine(lines[3]!)).toEqual([
      { kind: 'heartbeat', seq: 20, receivedAt: 1796280487420, counter: 717 },
    ])
  })

  it('keeps whole prices and sizes with fewer places than the increment exact', () => {
    const message = JSON.stringify({
      channel: 'market_trades',
      timestamp: '2026-12-03T06:48:07.000000000Z',
      sequence_num: 41,
      events: [
        {
          type: 'update',
          trades: [
            {
              product_id: 'ETH-USD',
              trade_id: '1',
              price: '1597',
              size: '0.02',
              time: '2026-12-03T06:48:06.9Z',
              side: 'BUY',
            },
          ],
        },
      ],
    })
    const [trade] = parseMessage(message, 0, FALLBACK_INCREMENTS)
    expect(trade).toMatchObject({ market: 'ETH-USD', price: 159700, size: 2000000, side: 'buy' })
  })

  it('gives the Trades of one message oldest first, as a snapshot lists them newest first', () => {
    const trade = (id: string, time: string, price: string) => ({
      product_id: 'BTC-USD',
      trade_id: id,
      price,
      size: '0.001',
      time,
      side: 'SELL',
    })
    const message = JSON.stringify({
      channel: 'market_trades',
      timestamp: '2026-12-03T06:48:07.000000000Z',
      sequence_num: 3,
      events: [
        {
          type: 'snapshot',
          trades: [
            trade('12', '2026-12-03T06:48:06.900Z', '56960.00'),
            trade('11', '2026-12-03T06:48:06.500Z', '56959.00'),
            trade('10', '2026-12-03T06:48:06.100Z', '56958.00'),
          ],
        },
      ],
    })
    const trades = parseMessage(message, 0, FALLBACK_INCREMENTS)
    expect(trades.map((t) => (t.kind === 'trade' ? t.price : null))).toEqual([
      5695800, 5695900, 5696000,
    ])
  })
})
