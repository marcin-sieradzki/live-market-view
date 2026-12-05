import { describe, expect, it } from 'vitest'
import { MARKETS, type MarketEvent, type MarketId } from './events.ts'
import { startFeed } from './feed.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'
import { fakeSockets, fakeTimers, heartbeat, snapshot } from './test-fakes.ts'

function setup(markets: MarketId[]) {
  const timers = fakeTimers()
  const socket = fakeSockets(timers.now)
  const events: MarketEvent[] = []
  const feed = startFeed(
    {
      connect: socket.connect,
      increments: FALLBACK_INCREMENTS,
      now: timers.now,
      schedule: timers.schedule,
      random: () => 0,
      markets,
    },
    (event) => events.push(event),
  )
  const states = () => events.flatMap((e) => (e.kind === 'connection' ? [e.state] : []))
  return { timers, socket, events, feed, states }
}

/** The subscribe and unsubscribe messages for the Book and Trades, as sent. */
const streams = (sent: unknown[]) =>
  (sent as { type: string; channel: string; product_ids: string[] }[]).filter(
    (m) => m.channel === 'level2' || m.channel === 'market_trades',
  )

describe('the Feed, as the streamed Markets change (seam 1, ADR 0018)', () => {
  it('subscribes the Book and Trades of the wanted Markets only', () => {
    const t = setup(['BTC-USD', 'SOL-USD'])
    t.socket.last.handlers.open()
    expect(streams(t.socket.last.sent)).toEqual([
      { type: 'subscribe', product_ids: ['BTC-USD', 'SOL-USD'], channel: 'market_trades' },
      { type: 'subscribe', product_ids: ['BTC-USD', 'SOL-USD'], channel: 'level2' },
    ])
  })

  it('subscribes a Market that joins and unsubscribes one that leaves, on the same connection', () => {
    const t = setup(['BTC-USD', 'ETH-USD'])
    t.socket.last.handlers.open()
    t.socket.last.sent.length = 0
    t.feed.stream(['BTC-USD', 'SOL-USD'])
    expect(t.socket.sockets).toHaveLength(1)
    expect(streams(t.socket.last.sent)).toEqual([
      { type: 'subscribe', product_ids: ['SOL-USD'], channel: 'market_trades' },
      { type: 'subscribe', product_ids: ['SOL-USD'], channel: 'level2' },
      { type: 'unsubscribe', product_ids: ['ETH-USD'], channel: 'market_trades' },
      { type: 'unsubscribe', product_ids: ['ETH-USD'], channel: 'level2' },
    ])
    t.socket.last.sent.length = 0
    t.feed.stream(['SOL-USD', 'BTC-USD'])
    expect(t.socket.last.sent).toEqual([])
  })

  it('sends nothing while disconnected, and subscribes the set as it is when the socket opens', () => {
    const t = setup(['BTC-USD', 'ETH-USD'])
    t.feed.stream(['ADA-USD'])
    t.socket.last.handlers.open()
    expect(streams(t.socket.last.sent)).toEqual([
      { type: 'subscribe', product_ids: ['ADA-USD'], channel: 'market_trades' },
      { type: 'subscribe', product_ids: ['ADA-USD'], channel: 'level2' },
    ])
  })

  it('passes on no Book or Trades of a Market after it leaves, as some are still on the way', () => {
    const t = setup(['BTC-USD', 'ETH-USD'])
    t.socket.last.handlers.open()
    t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
    t.socket.last.handlers.message(snapshot(1, 'ETH-USD'))
    t.feed.stream(['BTC-USD'])
    t.socket.last.handlers.message(snapshot(2, 'ETH-USD'))
    t.socket.last.handlers.message(heartbeat(3))
    const books = t.events.flatMap((e) => (e.kind === 'book' ? [e.market] : []))
    expect(books).toEqual(['BTC-USD', 'ETH-USD'])
    // Its last Book is Stale, as nothing updates it; a message the Feed dropped is no Gap.
    expect(t.events.filter((e) => e.kind === 'stale')).toEqual([
      { kind: 'stale', receivedAt: 0, reason: 'left', markets: ['ETH-USD'] },
    ])
  })

  it('makes a Market that joins Stale until its snapshot, the Connection state staying live', () => {
    const t = setup(['BTC-USD'])
    t.socket.last.handlers.open()
    t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
    t.feed.stream(['BTC-USD', 'SOL-USD'])
    expect(t.events.filter((e) => e.kind === 'stale' || e.kind === 'streams').slice(1)).toEqual([
      { kind: 'streams', receivedAt: 0, markets: ['BTC-USD', 'SOL-USD'] },
      { kind: 'stale', receivedAt: 0, reason: 'joined', markets: ['SOL-USD'] },
    ])
    t.socket.last.handlers.message(snapshot(1, 'SOL-USD'))
    expect(t.states()).toEqual(['connecting', 'live'])
  })

  it('subscribes the ticker of all ten Markets, whichever stream in full', () => {
    const t = setup(['ETH-USD'])
    t.socket.last.handlers.open()
    expect(t.socket.last.sent).toContainEqual({
      type: 'subscribe',
      product_ids: [...MARKETS],
      channel: 'ticker',
    })
  })

  it('says which Markets stream, at the start and as they change', () => {
    const t = setup(['ETH-USD'])
    t.feed.stream(['ETH-USD', 'ADA-USD'])
    expect(t.events.filter((e) => e.kind === 'streams')).toEqual([
      { kind: 'streams', receivedAt: 0, markets: ['ETH-USD'] },
      { kind: 'streams', receivedAt: 0, markets: ['ETH-USD', 'ADA-USD'] },
    ])
  })

  it('gives every Market’s increments at the start, so ticker prices can be read', () => {
    const t = setup(['ETH-USD'])
    expect(t.events.filter((e) => e.kind === 'increments')).toHaveLength(10)
  })

  it('after a reconnect, resubscribes the Markets streamed now, not those it started with', () => {
    const t = setup(['BTC-USD', 'ETH-USD'])
    t.socket.last.handlers.open()
    t.feed.stream(['ETH-USD', 'SOL-USD'])
    t.socket.last.handlers.close()
    t.timers.advance(1000)
    t.socket.last.handlers.open()
    expect(streams(t.socket.last.sent)).toEqual([
      { type: 'subscribe', product_ids: ['ETH-USD', 'SOL-USD'], channel: 'market_trades' },
      { type: 'subscribe', product_ids: ['ETH-USD', 'SOL-USD'], channel: 'level2' },
    ])
  })

  it('on a Gap with four Markets streamed, marks all four Stale and stays stale until all four rebuild', () => {
    const four = ['BTC-USD', 'SOL-USD', 'XRP-USD', 'ADA-USD'] as const
    const t = setup([...four])
    t.socket.last.handlers.open()
    four.forEach((market, i) => t.socket.last.handlers.message(snapshot(i, market)))
    t.socket.last.handlers.message(heartbeat(9))
    expect(t.events.filter((e) => e.kind === 'stale').at(-1)).toEqual({
      kind: 'stale',
      receivedAt: 0,
      reason: 'gap',
    })
    t.timers.advance(1000)
    t.socket.last.handlers.open()
    four.slice(0, 3).forEach((market, i) => t.socket.last.handlers.message(snapshot(i, market)))
    expect(t.states().at(-1)).toBe('stale')
    t.socket.last.handlers.message(snapshot(3, 'ADA-USD'))
    expect(t.states().at(-1)).toBe('live')
  })

  it('stops waiting for the snapshot of a Market that left before it came', () => {
    const t = setup(['BTC-USD', 'ETH-USD'])
    t.socket.last.handlers.open()
    t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
    t.socket.last.handlers.message(heartbeat(2))
    t.timers.advance(1000)
    t.socket.last.handlers.open()
    t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
    expect(t.states().at(-1)).toBe('stale')
    t.feed.stream(['BTC-USD'])
    expect(t.states().at(-1)).toBe('live')
  })
})
