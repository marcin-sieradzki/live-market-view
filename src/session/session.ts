import { applyEvent, createMarketState, type MarketEvent } from '../market/market-state.ts'
import { createFrameUpdater, type FrameUpdate, type Wanted } from './frame-update.ts'

/**
 * Live events pass through the Session into market state. Recording and Replay join here later
 * (ADR 0005); live and Replay will differ only in where the events come from.
 */
export function createSession() {
  const state = createMarketState()
  const updater = createFrameUpdater()
  const received = { messages: 0, events: 0 }
  return {
    receive(event: MarketEvent): void {
      received.events += 1
      applyEvent(state, event)
    },
    /** Called once per Feed message, before its events arrive through `receive`. */
    countMessage(): void {
      received.messages += 1
    },
    /** What changed since the last pull, for the tab and Market the view shows. */
    takeFrameUpdate(wanted?: Wanted): FrameUpdate | null {
      const update = updater.take(state, received, wanted)
      received.messages = 0
      received.events = 0
      return update
    },
  }
}

export type Session = ReturnType<typeof createSession>
