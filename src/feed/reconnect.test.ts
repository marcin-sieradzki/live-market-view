import { describe, expect, it } from 'vitest'
import type { MarketEvent } from './events.ts'
import { backoffMs, startFeed } from './feed.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'
import { fakeSockets, fakeTimers, heartbeat, snapshot } from './test-fakes.ts'

function setup(options: { random?: () => number; restarted?: boolean } = {}) {
  const timers = fakeTimers()
  const socket = fakeSockets(timers.now)
  const events: MarketEvent[] = []
  const feed = startFeed(
    {
      connect: socket.connect,
      increments: FALLBACK_INCREMENTS,
      now: timers.now,
      schedule: timers.schedule,
      random: options.random ?? (() => 0),
      restarted: options.restarted,
    },
    (event) => events.push(event),
  )
  /** The Connection states named so far, in order. */
  const states = () => events.flatMap((e) => (e.kind === 'connection' ? [e.state] : []))
  const staleReasons = () => events.flatMap((e) => (e.kind === 'stale' ? [e.reason] : []))
  return { timers, socket, events, feed, states, staleReasons }
}

/** Opens the latest socket and sends both Markets' snapshots, so the Feed is live. */
function goLive(t: ReturnType<typeof setup>) {
  t.socket.last.handlers.open()
  t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
  t.socket.last.handlers.message(snapshot(1, 'ETH-USD'))
}

describe('the Feed, when messages go missing (ADR 0007)', () => {
  it('treats a skipped sequence number as a Gap: every Book Stale, the socket closed, a resubscribe after 1 s', () => {
    const t = setup()
    goLive(t)
    t.socket.last.handlers.message(heartbeat(2))
    t.socket.last.handlers.message(heartbeat(4))
    t.socket.last.handlers.message(heartbeat(5))

    expect(t.staleReasons()).toEqual(['gap'])
    expect(t.states()).toEqual(['connecting', 'live', 'stale'])
    expect(t.socket.sockets[0]!.closed).toBe(true)
    // Nothing after the Gap is passed on from the broken connection.
    expect(t.events.filter((e) => e.kind === 'heartbeat').map((e) => e.seq)).toEqual([2])

    t.timers.advance(999)
    expect(t.socket.sockets).toHaveLength(1)
    t.timers.advance(1)
    expect(t.socket.sockets).toHaveLength(2)
    expect(t.socket.last.at).toBe(1000)
  })

  it('after reconnecting, stays stale until both Markets\u2019 fresh snapshots arrive, then is live again', () => {
    const t = setup()
    goLive(t)
    t.socket.last.handlers.message(heartbeat(3))
    t.timers.advance(1000)
    t.socket.last.handlers.open()
    expect(t.socket.last.sent).toHaveLength(4)
    expect(t.states().at(-1)).toBe('stale')
    // The sequence restarts at 0 on the new connection.
    t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
    expect(t.states().at(-1)).toBe('stale')
    t.socket.last.handlers.message(snapshot(1, 'ETH-USD'))
    expect(t.states()).toEqual(['connecting', 'live', 'stale', 'live'])
    const snapshots = t.events.filter((e) => e.kind === 'book' && e.snapshot)
    expect(snapshots).toHaveLength(4)
  })

  it('treats 5 s without any message as a dead connection, and any message resets the wait', () => {
    const t = setup()
    goLive(t)
    t.timers.advance(4900)
    t.socket.last.handlers.message(heartbeat(2))
    t.timers.advance(4999)
    expect(t.staleReasons()).toEqual([])
    t.timers.advance(1)
    expect(t.staleReasons()).toEqual(['silence'])
    expect(t.states().at(-1)).toBe('reconnecting')
    expect(t.socket.sockets[0]!.closed).toBe(true)
    t.timers.advance(1000)
    expect(t.socket.sockets).toHaveLength(2)
  })

  it('reconnects when the socket closes on its own', () => {
    const t = setup()
    goLive(t)
    t.socket.last.handlers.close()
    expect(t.staleReasons()).toEqual(['closed'])
    expect(t.states().at(-1)).toBe('reconnecting')
    t.timers.advance(1000)
    expect(t.socket.sockets).toHaveLength(2)
  })

  it('backs off 1, 2, 4, 8, 16 s, then 30 s at most, and is offline from the third failure on', () => {
    const t = setup()
    // Every attempt fails: the socket never opens and the 5 s watchdog gives up on it.
    const gaps: number[] = []
    const states: string[] = []
    for (let i = 0; i < 8; i += 1) {
      const count = t.socket.sockets.length
      const before = t.timers.now()
      while (t.socket.sockets.length === count) t.timers.advance(1)
      gaps.push(t.timers.now() - before - 5000)
      states.push(t.states().at(-1)!)
    }
    expect(gaps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
    expect(states).toEqual([
      'reconnecting',
      'reconnecting',
      'offline',
      'offline',
      'offline',
      'offline',
      'offline',
      'offline',
    ])
    // A rebuilt Book resets the backoff.
    goLive(t)
    expect(t.states().at(-1)).toBe('live')
    t.socket.last.handlers.close()
    t.timers.advance(1000)
    expect(t.socket.last.at).toBe(t.timers.now())
  })

  it('adds up to 20% jitter to each wait, never less than the wait itself', () => {
    for (const attempt of [0, 1, 2, 5, 9]) {
      const base = [1000, 2000, 4000, 30000, 30000][[0, 1, 2, 5, 9].indexOf(attempt)]!
      expect(backoffMs(attempt, () => 0)).toBe(base)
      expect(backoffMs(attempt, () => 0.999999)).toBe(base * 1.2 - 1)
      expect(backoffMs(attempt, () => 0.5)).toBe(base * 1.1)
    }
  })

  it('after a worker restart, starts with every Book Stale until the snapshots arrive', () => {
    const t = setup({ restarted: true })
    expect(t.staleReasons()).toEqual(['restart'])
    t.socket.last.handlers.open()
    t.socket.last.handlers.message(snapshot(0, 'BTC-USD'))
    t.socket.last.handlers.message(snapshot(1, 'ETH-USD'))
    expect(t.states()).toEqual(['reconnecting', 'stale', 'live'])
  })

  it('stops reconnecting once stopped', () => {
    const t = setup()
    goLive(t)
    t.feed.stop()
    t.timers.advance(60_000)
    expect(t.socket.sockets).toHaveLength(1)
    expect(t.socket.sockets[0]!.closed).toBe(true)
  })
})
