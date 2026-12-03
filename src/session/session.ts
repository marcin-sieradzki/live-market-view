import { applyEvent, createMarketState, type MarketEvent } from '../market/market-state.ts'
import { createFrameUpdater, type FrameUpdate } from './frame-update.ts'

/**
 * Live events pass through the Session into market state. Recording and Replay join here later
 * (ADR 0005); live and Replay will differ only in where the events come from.
 */
export function createSession() {
  const state = createMarketState()
  const updater = createFrameUpdater()
  return {
    receive(event: MarketEvent): void {
      applyEvent(state, event)
    },
    takeFrameUpdate(): FrameUpdate | null {
      return updater.take(state)
    },
  }
}

export type Session = ReturnType<typeof createSession>
