import { describe, expect, it } from 'vitest'
import samples from '../../fixtures/coinbase-samples.ndjson?raw'
import { MARKETS, type MarketEvent } from './events.ts'
import { startFeed, type Connect } from './feed.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'
import { fakeSockets, fakeTimers, heartbeat } from './test-fakes.ts'

function options(connect: Connect, now: () => number) {
  const timers = fakeTimers()
  return {
    connect,
    increments: FALLBACK_INCREMENTS,
    now,
    schedule: timers.schedule,
    random: () => 0,
  }
}

describe('the Feed', () => {
  it('subscribes to heartbeats, Trades and the Book for both Markets once the socket opens', () => {
    const socket = fakeSockets()
    startFeed(
      options(socket.connect, () => 0),
      () => {},
    )
    expect(socket.last.sent).toEqual([])
    socket.last.handlers.open()
    expect(socket.last.sent).toEqual([
      { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channel: 'heartbeats' },
      { type: 'subscribe', product_ids: [...MARKETS], channel: 'ticker' },
      { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channel: 'market_trades' },
      { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channel: 'level2' },
    ])
  })

  it('names the Connection state, and turns messages into events stamped with their receive time', () => {
    const socket = fakeSockets()
    const events: MarketEvent[] = []
    let clock = 1000
    startFeed(
      options(socket.connect, () => clock),
      (event) => events.push(event),
    )
    socket.last.handlers.open()
    clock = 1250
    // The sample is the 31st message of its connection; send the 30 before it as heartbeats.
    for (let seq = 0; seq < 30; seq += 1) socket.last.handlers.message(heartbeat(seq))
    socket.last.handlers.message(samples.trim().split('\n')[4]!.split('\t')[1]!)
    socket.last.handlers.close()
    expect(
      events
        .filter((e) => e.kind !== 'heartbeat' && e.kind !== 'streams')
        .filter((e) => e.kind !== 'increments' || e.market === 'ETH-USD')
        .map((e) => (e.kind === 'trade' ? [e.kind, e.price, e.receivedAt] : e)),
    ).toEqual([
      {
        kind: 'increments',
        receivedAt: 1000,
        market: 'ETH-USD',
        increments: FALLBACK_INCREMENTS['ETH-USD'],
      },
      { kind: 'connection', receivedAt: 1000, state: 'connecting' },
      { kind: 'connection', receivedAt: 1000, state: 'live' },
      ['trade', 159672, 1250],
      { kind: 'stale', receivedAt: 1250, reason: 'closed' },
      { kind: 'connection', receivedAt: 1250, state: 'reconnecting' },
    ])
  })
})
