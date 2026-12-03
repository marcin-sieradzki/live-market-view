import { encodeMessage } from './encode.ts'
import type { Increments, MarketEvent, MarketId } from './events.ts'
import type { Connect } from './feed.ts'
import type { Schedule } from './schedule.ts'

/** What Stress mode plays: Feed messages as market events, `at` ms into a Recording `period` long. */
export interface StressFeedSource {
  messages: readonly { at: number; events: readonly MarketEvent[] }[]
  period: number
  increments: Record<MarketId, Increments>
}

export interface StressFeedOptions {
  schedule: Schedule
  now: () => number
  /** How many times the recorded message rate to play at: 1, 10 or 50 (ADR 0008). */
  load: number
}

/**
 * A Feed that plays a Recording's messages as raw Coinbase text, `load` times as fast as they were
 * received, over and over, so the adapter parses them as it would the socket's (ADR 0008).
 *
 * Like the fixture Feed, each connection starts again at the first message (the Recording's
 * snapshots) with sequence number 0, and every pass through the Recording, on any connection,
 * raises the trade ids past the pass before and moves exchange times on by the Recording's length,
 * so the Trades keep building new Candles and none is dropped as a repeat.
 */
export function connectStress(source: StressFeedSource, options: StressFeedOptions) {
  const { schedule, now } = options
  const { messages, increments } = source
  const period = Math.max(1, source.period)
  let load = options.load
  let lowestId = Infinity
  let highestId = -Infinity
  for (const message of messages) {
    for (const event of message.events) {
      if (event.kind !== 'trade') continue
      lowestId = Math.min(lowestId, Number(event.tradeId))
      highestId = Math.max(highestId, Number(event.tradeId))
    }
  }
  const idStep = highestId >= lowestId ? highestId - lowestId + 1 : 0
  /** Passes through the Recording so far, across loops and connections. */
  let passes = 0
  /** Open connections: each moves its Playhead on to now at the load so far, then plays. */
  const playing = new Set<() => void>()

  const shifted = (events: readonly MarketEvent[], pass: number): readonly MarketEvent[] => {
    if (pass === 0) return events
    return events.map((event) =>
      event.kind === 'trade'
        ? {
            ...event,
            tradeId: String(Number(event.tradeId) + pass * idStep),
            time: event.time + pass * period,
          }
        : event,
    )
  }

  const connect: Connect = (handlers) => {
    let closed = false
    let cancel = () => {}
    let pass = 0
    /** Passes this connection has finished. */
    let loop = 0
    let next = 0
    let seq = 0
    /** Recorded ms played on this connection, all passes together. */
    let playhead = 0
    let movedAt = 0
    const play = () => {
      cancel()
      if (closed) return
      const t = now()
      playhead += (t - movedAt) * load
      movedAt = t
      for (;;) {
        if (next === messages.length) {
          next = 0
          loop += 1
          pass = passes++
          // A Recording with no messages has nothing to play.
          if (messages.length === 0) return
        }
        const message = messages[next]!
        const due = loop * period + message.at
        if (due > playhead) {
          cancel = schedule(play, Math.max(0, (due - playhead) / load))
          return
        }
        handlers.message(encodeMessage(seq, shifted(message.events, pass), increments))
        if (closed) return
        seq += 1
        next += 1
      }
    }
    cancel = schedule(() => {
      movedAt = now()
      pass = passes++
      playing.add(play)
      handlers.open()
      play()
    }, 0)
    return {
      send: () => {},
      close() {
        if (closed) return
        closed = true
        cancel()
        playing.delete(play)
        handlers.close()
      },
    }
  }

  return {
    connect,
    /** Changes the load from now on; what was already played keeps its pace. */
    setLoad(next: number): void {
      for (const play of playing) play()
      load = next
      for (const play of playing) play()
    },
  }
}
