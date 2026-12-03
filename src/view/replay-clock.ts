import type { SessionClock } from '../session/protocol.ts'

/** A ui-sdk control showing a live value gets it at most four times a second (ADR 0015). */
const EVERY_MS = 250

/**
 * The Session's clock as React's transport bar reads it: the frame loop publishes every Frame
 * update's clock, and listeners hear of it at most every 250 ms, or at once for a seek or a
 * change of source.
 */
export function createReplayClock() {
  let current: SessionClock | null = null
  let sentAt = -Infinity
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    publish(clock: SessionClock, now: number, atOnce = false): void {
      if (!atOnce && now - sentAt < EVERY_MS) return
      current = clock
      sentAt = now
      for (const listener of listeners) listener()
    },
  }
}

/** The one the app uses. */
export const replayClock = createReplayClock()
