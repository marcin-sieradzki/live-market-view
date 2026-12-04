import { describe, expect, it } from 'vitest'
import samples from '../../fixtures/coinbase-samples.ndjson?raw'
// Written from the documented `ticker` message shape (Coinbase Advanced Trade WebSocket); still
// to be checked against a capture from a real browser session, as the other samples were.
import tickerSamples from '../../fixtures/coinbase-ticker.ndjson?raw'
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
        tradeId: 1155430937,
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

  it('orders Trades of one millisecond by their microseconds, then by trade id', () => {
    const trade = (id: string, time: string) => ({
      product_id: 'BTC-USD',
      trade_id: id,
      price: '56960.00',
      size: '0.001',
      time,
      side: 'SELL',
    })
    // Coinbase lists a message's Trades newest first, with microsecond times.
    const message = JSON.stringify({
      channel: 'market_trades',
      timestamp: '2026-12-03T06:48:07.000000000Z',
      sequence_num: 4,
      events: [
        {
          type: 'update',
          trades: [
            trade('14', '2026-12-03T06:48:06.637900Z'),
            trade('13', '2026-12-03T06:48:06.637900Z'),
            trade('12', '2026-12-03T06:48:06.637350Z'),
            trade('11', '2026-12-03T06:48:06.637010Z'),
          ],
        },
      ],
    })
    const trades = parseMessage(message, 0, FALLBACK_INCREMENTS)
    expect(trades.map((t) => (t.kind === 'trade' ? t.tradeId : null))).toEqual([11, 12, 13, 14])
    expect(trades.map((t) => (t.kind === 'trade' ? t.time : null))).toEqual(
      Array(4).fill(Date.UTC(2026, 11, 3, 6, 48, 6, 637)),
    )
  })

  it('turns a level2 snapshot into one Book event per Market, with integer prices and sizes', () => {
    expect(parseLine(lines[0]!)).toEqual([
      {
        kind: 'book',
        seq: 1,
        receivedAt: 1796280487223,
        market: 'BTC-USD',
        snapshot: true,
        bids: [5696243, 6255087, 5696051, 17853],
        asks: [5696244, 2000000, 5696304, 17853],
      },
    ])
  })

  it('reads a level2 update as changed Levels, a new quantity of "0" as size 0 (a removal)', () => {
    const message = JSON.stringify({
      channel: 'l2_data',
      timestamp: '2026-12-03T06:48:06.586896473Z',
      sequence_num: 9,
      events: [
        {
          type: 'update',
          product_id: 'ETH-USD',
          updates: [
            { side: 'offer', event_time: '', price_level: '1596.73', new_quantity: '0' },
            { side: 'bid', event_time: '', price_level: '1596.70', new_quantity: '1.5' },
          ],
        },
      ],
    })
    expect(parseMessage(message, 7, FALLBACK_INCREMENTS)).toEqual([
      {
        kind: 'book',
        seq: 9,
        receivedAt: 7,
        market: 'ETH-USD',
        snapshot: false,
        bids: [159670, 150000000],
        asks: [159673, 0],
      },
    ])
  })
})

describe('the Coinbase feed adapter, on the ticker channel (ADR 0018)', () => {
  const [snapshotLine, updateLine] = tickerSamples.trim().split('\n') as [string, string]

  it('turns a ticker snapshot into one ticker event per Market, in integer ticks', () => {
    expect(parseLine(snapshotLine)).toEqual([
      {
        kind: 'ticker',
        seq: 0,
        receivedAt: 1796375520120,
        market: 'BTC-USD',
        price: 5696243,
        change: -125,
        volume: 6654130128746,
        bid: 5696242,
        ask: 5696243,
      },
      {
        kind: 'ticker',
        seq: 0,
        receivedAt: 1796375520120,
        market: 'SOL-USD',
        price: 12137,
        change: 341,
        volume: 201045511523941,
        bid: 12136,
        ask: 12138,
      },
      {
        kind: 'ticker',
        seq: 0,
        receivedAt: 1796375520120,
        market: 'XRP-USD',
        price: 20411,
        change: 87,
        volume: 118129901517301,
        bid: 20410,
        ask: 20412,
      },
    ])
  })

  it('reads an update the same way, with its sequence number', () => {
    expect(parseLine(updateLine)).toMatchObject([
      { kind: 'ticker', seq: 1, market: 'SOL-USD', price: 12141, change: 344 },
    ])
  })
})
