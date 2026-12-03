import type { Connect } from './feed.ts'
import type { Schedule } from './schedule.ts'

export { realSchedule, type Schedule } from './schedule.ts'

export interface FixtureOptions {
  schedule: Schedule
  now: () => number
  /** Plays the file again after its end, so the app never runs out of Feed. */
  loop?: boolean
  /** Seconds into the fixture at which one sequence number is skipped, once: a Gap. */
  gapAt?: number
  /** Seconds into the fixture at which the connection falls silent without closing, once. */
  silenceAt?: number
}

/** The pause between the end of the file and its next loop. */
const LOOP_PAUSE_MS = 1000

/** Moves an ISO time forward by `ms`. */
function shiftTime(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString()
}

interface RawMessage {
  channel?: string
  sequence_num: number
  timestamp?: string
  events?: {
    type?: string
    trades?: { time: string; trade_id: string }[]
    updates?: { event_time: string }[]
  }[]
}

/**
 * A recorded message as sent `shiftMs` later, numbered `seq` on its connection, its trade ids
 * raised by `idShift`.
 */
function restamp(text: string, seq: number, shiftMs: number, idShift: number): string {
  const message = JSON.parse(text) as RawMessage
  message.sequence_num = seq
  if (idShift !== 0) {
    for (const event of message.events ?? []) {
      for (const trade of event.trades ?? []) {
        trade.trade_id = String(Number(trade.trade_id) + idShift)
      }
    }
  }
  if (shiftMs !== 0) {
    if (message.timestamp) message.timestamp = shiftTime(message.timestamp, shiftMs)
    for (const event of message.events ?? []) {
      for (const trade of event.trades ?? []) trade.time = shiftTime(trade.time, shiftMs)
      for (const level of event.updates ?? []) {
        level.event_time = shiftTime(level.event_time, shiftMs)
      }
    }
  }
  return JSON.stringify(message)
}

/**
 * A Feed read from a recorded NDJSON file (`<receivedAt ms>\t<message json>` per line) instead of
 * the socket, each message played at its recorded distance from the first.
 *
 * The fixture keeps one clock from its first connection on. Like Coinbase, each new connection
 * starts again with the snapshots and sequence number 0; its exchange times are moved forward by
 * the fixture's time, and every pass through the file (a loop or a new connection) raises the trade
 * ids, so Trades keep moving forward and none is dropped as a repeat. Only the first pass sends the
 * recent-Trades snapshot: on a real reconnect it repeats Trades already taken. `gapAt` and `silenceAt`
 * break the Feed once each, so the app's Stale and reconnect can be seen (ADR 0007).
 */
export function connectFixture(text: string, options: FixtureOptions): Connect {
  const { schedule, now } = options
  const lines = text
    .split('\n')
    .filter((line) => line.includes('\t'))
    .map((line) => {
      const tab = line.indexOf('\t')
      const message = line.slice(tab + 1)
      const raw = JSON.parse(message) as RawMessage
      const tradeSnapshot = raw.channel === 'market_trades' && raw.events?.[0]?.type === 'snapshot'
      return { at: Number(line.slice(0, tab)), message, seq: raw.sequence_num, tradeSnapshot }
    })
  let lowestId = Infinity
  let highestId = -Infinity
  for (const line of lines) {
    const raw = JSON.parse(line.message) as RawMessage
    for (const event of raw.events ?? []) {
      for (const trade of event.trades ?? []) {
        lowestId = Math.min(lowestId, Number(trade.trade_id))
        highestId = Math.max(highestId, Number(trade.trade_id))
      }
    }
  }
  /** How far each pass raises the trade ids: past every id of the pass before. */
  const idStep = highestId >= lowestId ? highestId - lowestId + 1 : 0
  /** Passes through the file so far, across loops and connections. */
  let passes = 0
  const start = lines[0]?.at ?? 0
  const period = (lines.at(-1)?.at ?? start) - start + LOOP_PAUSE_MS
  const gapAtMs = options.gapAt === undefined ? Infinity : options.gapAt * 1000
  const silenceAtMs = options.silenceAt === undefined ? Infinity : options.silenceAt * 1000
  let origin: number | null = null
  let gapDone = false
  let silenceDone = false

  return (handlers) => {
    let closed = false
    let cancel = () => {}
    const close = () => {
      if (closed) return
      closed = true
      cancel()
      handlers.close()
    }
    let opened = 0
    let loop = 0
    let pass = 0
    let next = 0
    let seq = 0
    /** Plays every line due by `elapsed` ms into this connection, then waits for the next. */
    const play = (elapsed: number) => {
      for (;;) {
        if (closed) return
        if (next === lines.length) {
          if (!options.loop) return close()
          loop += 1
          next = 0
          pass = passes++
        }
        const line = lines[next]!
        const due = loop * period + line.at - start
        if (due > elapsed) {
          cancel = schedule(() => play(due), due - elapsed)
          return
        }
        if (pass > 0 && line.tradeSnapshot) {
          next += 1
          continue
        }
        const fixtureTime = opened - origin! + due
        if (!silenceDone && fixtureTime >= silenceAtMs) {
          silenceDone = true
          return
        }
        if (!gapDone && fixtureTime >= gapAtMs) {
          gapDone = true
          seq += 1
        }
        const shift = opened - origin! + loop * period
        const idShift = pass * idStep
        handlers.message(
          seq === line.seq && shift === 0 && idShift === 0
            ? line.message
            : restamp(line.message, seq, shift, idShift),
        )
        seq += 1
        next += 1
      }
    }
    cancel = schedule(() => {
      opened = now()
      origin ??= opened
      pass = passes++
      handlers.open()
      play(0)
    }, 0)
    return { send: () => {}, close }
  }
}

const CANDLES_PATH = /\/products\/([A-Z]+-[A-Z]+)\/candles$/
const PAGE_ROWS = 300

/**
 * A stand-in for the Exchange REST API's candles endpoint, answering from a saved file:
 * `{ "<market>": [[time, low, high, open, close, volume], ...newest first] }`.
 */
export function fixtureExchange(text: string): typeof fetch {
  const byMarket = JSON.parse(text) as Record<string, number[][]>
  return async (input) => {
    const url = new URL(String(input))
    const rows = byMarket[CANDLES_PATH.exec(url.pathname)?.[1] ?? '']
    if (!rows) return new Response('{"message":"NotFound"}', { status: 404 })
    const seconds = (name: string, fallback: number) => {
      const value = url.searchParams.get(name)
      return value === null ? fallback : Date.parse(value) / 1000
    }
    const start = seconds('start', -Infinity)
    const end = seconds('end', Infinity)
    const page = rows.filter(([time]) => time! >= start && time! <= end).slice(0, PAGE_ROWS)
    return new Response(JSON.stringify(page))
  }
}
