// Fakes for the feed adapter's seam (docs/testing-seams.md): timers and the socket. Tests only.
import type { Connect, ConnectionHandlers } from './feed.ts'

/** A clock and a Schedule that only move when the test calls `advance`. */
export function fakeTimers() {
  let now = 0
  let pending: { at: number; run: () => void }[] = []
  return {
    now: () => now,
    schedule(run: () => void, ms: number) {
      const timer = { at: now + ms, run }
      pending.push(timer)
      return () => {
        pending = pending.filter((t) => t !== timer)
      }
    },
    advance(ms: number) {
      const until = now + ms
      for (;;) {
        const next = pending.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0]
        if (!next) break
        pending = pending.filter((t) => t !== next)
        now = next.at
        next.run()
      }
      now = until
    },
  }
}

export interface FakeSocket {
  handlers: ConnectionHandlers
  sent: unknown[]
  /** True once the adapter closed it. */
  closed: boolean
  /** When the adapter opened it, on the fake clock. */
  at: number
}

/** Every connection the adapter opens; like a real socket, closing it reports `close`. */
export function fakeSockets(now: () => number = () => 0) {
  const sockets: FakeSocket[] = []
  const connect: Connect = (handlers) => {
    const socket: FakeSocket = { handlers, sent: [], closed: false, at: now() }
    sockets.push(socket)
    return {
      send: (text) => socket.sent.push(JSON.parse(text)),
      close: () => {
        socket.closed = true
        handlers.close()
      },
    }
  }
  return {
    connect,
    sockets,
    get last(): FakeSocket {
      const socket = sockets.at(-1)
      if (!socket) throw new Error('never connected')
      return socket
    },
  }
}

/** A raw Coinbase message (docs/coinbase-feed.md). */
export function heartbeat(seq: number): string {
  return JSON.stringify({
    channel: 'heartbeats',
    timestamp: '2026-12-03T06:48:06.764114434Z',
    sequence_num: seq,
    events: [{ current_time: '2026-12-03 06:48:06.7623593 +0000 UTC', heartbeat_counter: seq }],
  })
}

/** A raw `l2_data` snapshot of one Market, one Level a side. */
export function snapshot(seq: number, market: string): string {
  const time = '2026-12-03T06:48:06.210574Z'
  return JSON.stringify({
    channel: 'l2_data',
    timestamp: '2026-12-03T06:48:06.559799217Z',
    sequence_num: seq,
    events: [
      {
        type: 'snapshot',
        product_id: market,
        updates: [
          { side: 'bid', event_time: time, price_level: '100.00', new_quantity: '1' },
          { side: 'offer', event_time: time, price_level: '100.01', new_quantity: '2' },
        ],
      },
    ],
  })
}
