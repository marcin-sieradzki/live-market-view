import { readMessage } from './coinbase.ts'
import {
  MARKETS,
  type ConnectionState,
  type Increments,
  type MarketEvent,
  type MarketId,
  type StaleReason,
} from './events.ts'
import type { Schedule } from './schedule.ts'

export interface ConnectionHandlers {
  open(): void
  message(text: string): void
  close(): void
}

export interface Connection {
  send(text: string): void
  close(): void
}

/** Opens one connection to the Feed: the real socket, or a fixture played back in time. */
export type Connect = (handlers: ConnectionHandlers) => Connection

export interface FeedOptions {
  connect: Connect
  increments: Record<MarketId, Increments>
  now: () => number
  schedule: Schedule
  /** 0 to 1, for the backoff's jitter: `Math.random` in the app, fixed in tests. */
  random: () => number
  /** The worker was restarted: every Book is Stale until the first snapshots arrive. */
  restarted?: boolean
  /** The Markets whose Book and Trades stream at first; BTC-USD and ETH-USD when left out. */
  markets?: readonly MarketId[]
}

export interface Feed {
  /**
   * Streams the Book and Trades of these Markets from now on (ADR 0018): subscribes those that
   * joined and unsubscribes those that left, on the same connection.
   */
  stream(markets: readonly MarketId[]): void
  /** Closes the connection and stops reconnecting. */
  stop(): void
}

/** The channels that carry a streamed Market's Trades and Book. */
const STREAMS = ['market_trades', 'level2'] as const

/** Heartbeats come about once a second; this long without any message is a dead connection. */
export const SILENCE_MS = 5000
const BACKOFF_FIRST_MS = 1000
const BACKOFF_MAX_MS = 30_000
/** The jitter adds up to this share of the delay, so many tabs don't reconnect in step. */
const JITTER = 0.2
/** After this many attempts in a row without a rebuilt Book, the Connection state is offline. */
const OFFLINE_AFTER = 3

/** The wait before reconnect attempt `attempt` (0 first): 1, 2, 4 … 30 s, plus jitter. */
export function backoffMs(attempt: number, random: () => number): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** attempt)
  return base + Math.floor(random() * base * JITTER)
}

/**
 * Keeps one connection to the Feed and turns its messages into market events (ADR 0003). A Gap
 * in the sequence numbers, 5 s of silence or a closed socket makes every Book Stale; the adapter
 * then reconnects with backoff, and the fresh snapshots rebuild the Books (ADR 0007).
 *
 * Connection state: `connecting` on the first attempt; `live` while connected with every Book
 * rebuilt; `stale` after a Gap, or while connected but waiting for a snapshot; `reconnecting`
 * while the connection is lost; `offline` after 3 failed attempts in a row (it keeps trying).
 */
export function startFeed(options: FeedOptions, onEvent: (event: MarketEvent) => void): Feed {
  const { increments, now, schedule, random } = options
  /** The Markets whose Book and Trades stream (ADR 0018). */
  let streamed: MarketId[] = [...(options.markets ?? ['BTC-USD', 'ETH-USD'])]
  // Every Market's increments go first, so market state can read its prices and its ticker's.
  for (const market of MARKETS) {
    onEvent({ kind: 'increments', receivedAt: now(), market, increments: increments[market] })
  }
  const tell = () => onEvent({ kind: 'streams', receivedAt: now(), markets: streamed })
  tell()

  let state: ConnectionState | null = null
  const name = (next: ConnectionState) => {
    if (next === state) return
    state = next
    onEvent({ kind: 'connection', receivedAt: now(), state })
  }

  /** Markets whose Book waits for a snapshot; every streamed Market while the Books are Stale. */
  const waiting = new Set<MarketId>()
  /** Markets that joined a live connection and wait for their snapshot; the Feed stays live. */
  const joining = new Set<MarketId>()
  /** Attempts in a row that ended before every Book was rebuilt. */
  let failures = 0
  let stopped = false
  let current: { connection: Connection; cancelWatchdog: () => void } | null = null
  let cancelRetry = () => {}

  const markStale = (reason: StaleReason) => {
    for (const market of streamed) waiting.add(market)
    joining.clear()
    onEvent({ kind: 'stale', receivedAt: now(), reason })
  }
  /** Asks the open connection to start or stop streaming these Markets' Book and Trades. */
  const send = (connection: Connection, type: string, markets: MarketId[]) => {
    if (markets.length === 0) return
    for (const channel of STREAMS)
      connection.send(JSON.stringify({ type, product_ids: markets, channel }))
  }
  /** True once the open connection has been sent its subscriptions. */
  let subscribed = false

  /** Ends the current connection, whatever went wrong, and plans the next attempt. */
  const drop = (reason: Exclude<StaleReason, 'restart'>) => {
    if (!current) return
    const { connection, cancelWatchdog } = current
    current = null
    cancelWatchdog()
    connection.close()
    markStale(reason)
    failures += 1
    if (failures >= OFFLINE_AFTER) name('offline')
    else name(reason === 'gap' ? 'stale' : 'reconnecting')
    cancelRetry = schedule(attempt, backoffMs(failures - 1, random))
  }

  const attempt = () => {
    if (stopped) return
    let lastSeq = -1
    let cancelWatchdog = () => {}
    const watch = () => {
      cancelWatchdog()
      cancelWatchdog = schedule(() => drop('silence'), SILENCE_MS)
    }
    // The handlers of a dropped connection are ignored: a real socket reports close later.
    const mine = () => current?.connection === connection
    const connection = options.connect({
      open() {
        if (!mine()) return
        watch()
        connection.send(
          JSON.stringify({ type: 'subscribe', product_ids: streamed, channel: 'heartbeats' }),
        )
        connection.send(
          JSON.stringify({ type: 'subscribe', product_ids: MARKETS, channel: 'ticker' }),
        )
        send(connection, 'subscribe', streamed)
        subscribed = true
        name(waiting.size > 0 ? 'stale' : 'live')
        if (waiting.size === 0) failures = 0
      },
      message(text) {
        if (!mine()) return
        watch()
        const { seq, events } = readMessage(text, now(), increments)
        if (seq !== lastSeq + 1) return drop('gap')
        lastSeq = seq
        for (const event of events) {
          // Some of a Market's messages are still on the way after it is unsubscribed.
          if ((event.kind === 'book' || event.kind === 'trade') && !streamed.includes(event.market))
            continue
          onEvent(event)
          if (event.kind === 'book' && event.snapshot) {
            waiting.delete(event.market)
            joining.delete(event.market)
          }
        }
        if (waiting.size === 0 && state !== 'live') {
          failures = 0
          name('live')
        }
      },
      close() {
        if (mine()) drop('closed')
      },
    })
    subscribed = false
    current = { connection, cancelWatchdog: () => cancelWatchdog() }
    // A connection that never opens is as dead as one that falls silent.
    watch()
  }

  if (options.restarted) markStale('restart')
  name(options.restarted ? 'reconnecting' : 'connecting')
  attempt()

  return {
    stream(markets) {
      const next = MARKETS.filter((market) => markets.includes(market))
      const joined = next.filter((market) => !streamed.includes(market))
      const left = streamed.filter((market) => !next.includes(market))
      if (joined.length === 0 && left.length === 0) return
      streamed = next
      tell()
      for (const market of left) {
        waiting.delete(market)
        joining.delete(market)
      }
      if (joined.length > 0) {
        for (const market of joined) (waiting.size > 0 ? waiting : joining).add(market)
        onEvent({ kind: 'stale', receivedAt: now(), reason: 'joined', markets: joined })
      }
      // A Market no longer streamed keeps its last Book, which nothing updates any more.
      if (left.length > 0)
        onEvent({ kind: 'stale', receivedAt: now(), reason: 'left', markets: left })
      // Unsubscribed and subscribed here only on a connection already told what to stream; one
      // still opening subscribes the whole set when it opens.
      if (current && subscribed) {
        send(current.connection, 'subscribe', joined)
        send(current.connection, 'unsubscribe', left)
      }
      if (waiting.size === 0 && current && subscribed && state !== 'live') {
        failures = 0
        name('live')
      }
    },
    stop() {
      stopped = true
      cancelRetry()
      const connection = current?.connection
      current?.cancelWatchdog()
      current = null
      connection?.close()
    },
  }
}
