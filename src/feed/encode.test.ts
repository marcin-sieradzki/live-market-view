import { describe, expect, it } from 'vitest'
import { readMessage } from './coinbase.ts'
import { encodeMessage } from './encode.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'
import { fromUnits } from './units.ts'

describe('a market event written back as the Feed sends it', () => {
  it('states whole units as the decimal string of the increment', () => {
    expect(fromUnits(5695768, '0.01')).toBe('56957.68')
    expect(fromUnits(83393, '0.00000001')).toBe('0.00083393')
    expect(fromUnits(7, '0.01')).toBe('0.07')
    expect(fromUnits(1200, '1')).toBe('1200')
    expect(fromUnits(0, '0.01')).toBe('0.00')
  })

  it('reads back as the same Trades, with the sequence number it was given', () => {
    const text = encodeMessage(
      7,
      [
        {
          kind: 'trade',
          seq: 0,
          receivedAt: 0,
          market: 'BTC-USD',
          tradeId: '901',
          price: 5695768,
          size: 83393,
          side: 'sell',
          time: Date.parse('2026-12-03T06:48:06.637Z'),
        },
        {
          kind: 'trade',
          seq: 0,
          receivedAt: 0,
          market: 'ETH-USD',
          tradeId: '902',
          price: 301250,
          size: 100000000,
          side: 'buy',
          time: Date.parse('2026-12-03T06:48:06.700Z'),
        },
      ],
      FALLBACK_INCREMENTS,
    )
    const raw = JSON.parse(text)
    expect(raw.channel).toBe('market_trades')
    expect(raw.events[0].trades[0]).toMatchObject({
      product_id: 'BTC-USD',
      trade_id: '901',
      price: '56957.68',
      size: '0.00083393',
      side: 'SELL',
      time: '2026-12-03T06:48:06.637Z',
    })
    const { seq, events } = readMessage(text, 50, FALLBACK_INCREMENTS)
    expect(seq).toBe(7)
    expect(events).toEqual([
      expect.objectContaining({ kind: 'trade', tradeId: '901', price: 5695768, side: 'sell' }),
      expect.objectContaining({ kind: 'trade', tradeId: '902', size: 100000000, side: 'buy' }),
    ])
  })

  it('reads back as the same Book snapshot or update, side by side', () => {
    const text = encodeMessage(
      3,
      [
        {
          kind: 'book',
          seq: 0,
          receivedAt: 0,
          market: 'ETH-USD',
          snapshot: true,
          bids: [301200, 5, 301100, 0],
          asks: [301300, 250000000],
        },
      ],
      FALLBACK_INCREMENTS,
    )
    const raw = JSON.parse(text)
    expect(raw.channel).toBe('l2_data')
    expect(raw.events[0].type).toBe('snapshot')
    expect(raw.events[0].updates[0]).toMatchObject({
      side: 'bid',
      price_level: '3012.00',
      new_quantity: '0.00000005',
    })
    expect(readMessage(text, 50, FALLBACK_INCREMENTS)).toEqual({
      seq: 3,
      events: [
        {
          kind: 'book',
          seq: 3,
          receivedAt: 50,
          market: 'ETH-USD',
          snapshot: true,
          bids: [301200, 5, 301100, 0],
          asks: [301300, 250000000],
        },
      ],
    })
  })
})
