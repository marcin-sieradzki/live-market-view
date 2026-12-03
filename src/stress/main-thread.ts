// Stress mode's main-thread parsing, the "before" of ADR 0004 (ADR 0008: it exists only for
// this comparison). Wiring outside the four layers (ADR 0009), loaded only when switched on.
import type { Increments, MarketEvent, MarketId } from '../feed/events.ts'
import { startFeed, type ConnectionHandlers } from '../feed/feed.ts'
import { realSchedule } from '../feed/schedule.ts'
import type { ToWorker } from '../session/protocol.ts'

/**
 * Runs the Feed adapter on the main thread: the worker sends each raw Stress message over as a
 * socket would deliver it, this thread parses it with the same adapter, and the events it read go
 * back to the worker's Session, one batch per message.
 */
export function parseOnMainThread(
  increments: Record<MarketId, Increments>,
  post: (message: ToWorker) => void,
) {
  let handlers: ConnectionHandlers | null = null
  let batch: MarketEvent[] = []
  const flush = (fromMessage: boolean) => {
    if (batch.length === 0 && !fromMessage) return
    post({ type: 'events', events: batch, fromMessage })
    batch = []
  }
  const feed = startFeed(
    {
      connect(next) {
        flush(false)
        handlers = next
        post({ type: 'stress-connect' })
        return {
          send: () => {},
          close() {
            if (handlers !== next) return
            handlers = null
            post({ type: 'stress-disconnect' })
          },
        }
      },
      increments,
      now: Date.now,
      schedule: realSchedule,
      random: Math.random,
    },
    (event) => batch.push(event),
  )
  // The adapter's first events (increments, Connection state) go over at once.
  flush(false)
  return {
    open() {
      handlers?.open()
      flush(false)
    },
    raw(text: string) {
      handlers?.message(text)
      flush(true)
    },
    stop() {
      feed.stop()
      flush(false)
    },
  }
}

export type MainThreadParser = ReturnType<typeof parseOnMainThread>
