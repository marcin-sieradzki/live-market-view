import { describe, expect, it } from 'vitest'
import samples from '../../fixtures/coinbase-samples.ndjson?raw'
import type { MarketEvent } from './events.ts'
import { startFeed, type Connect, type ConnectionHandlers } from './feed.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'

function fakeConnection() {
  const sent: unknown[] = []
  let handlers: ConnectionHandlers | undefined
  const connect: Connect = (h) => {
    handlers = h
    return { send: (text) => sent.push(JSON.parse(text)), close: () => h.close() }
  }
  return {
    connect,
    sent,
    get handlers() {
      if (!handlers) throw new Error('not connected')
      return handlers
    },
  }
}

describe('the Feed', () => {
  it('subscribes to heartbeats, Trades and the Book for both Markets once the socket opens', () => {
    const socket = fakeConnection()
    startFeed({ connect: socket.connect, increments: FALLBACK_INCREMENTS, now: () => 0 }, () => {})
    expect(socket.sent).toEqual([])
    socket.handlers.open()
    expect(socket.sent).toEqual([
      { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channel: 'heartbeats' },
      { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channel: 'market_trades' },
      { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channel: 'level2' },
    ])
  })

  it('names the Connection state, and turns messages into events stamped with their receive time', () => {
    const socket = fakeConnection()
    const events: MarketEvent[] = []
    let clock = 1000
    startFeed(
      { connect: socket.connect, increments: FALLBACK_INCREMENTS, now: () => clock },
      (event) => events.push(event),
    )
    socket.handlers.open()
    clock = 1250
    socket.handlers.message(samples.trim().split('\n')[4]!.split('\t')[1]!)
    socket.handlers.close()
    expect(events.map((e) => (e.kind === 'trade' ? [e.kind, e.price, e.receivedAt] : e))).toEqual([
      {
        kind: 'increments',
        receivedAt: 1000,
        market: 'BTC-USD',
        increments: FALLBACK_INCREMENTS['BTC-USD'],
      },
      {
        kind: 'increments',
        receivedAt: 1000,
        market: 'ETH-USD',
        increments: FALLBACK_INCREMENTS['ETH-USD'],
      },
      { kind: 'connection', receivedAt: 1000, state: 'live' },
      ['trade', 159672, 1250],
      { kind: 'connection', receivedAt: 1250, state: 'offline' },
    ])
  })
})
