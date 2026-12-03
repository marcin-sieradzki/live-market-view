import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/coinbase-60s.ndjson?raw'
import { startFeed } from './feed/feed.ts'
import { connectFixture, type Schedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS } from './feed/increments.ts'
import { createSession } from './session/session.ts'

const runAtOnce: Schedule = (run) => {
  queueMicrotask(run)
  return () => {}
}

describe('the fixture Recording, from the Feed through the Session', () => {
  it('ends with each Market’s last price at its last recorded Trade, every Trade sent once', async () => {
    const session = createSession()
    let finished = false
    startFeed(
      {
        connect: (handlers) =>
          connectFixture(
            fixture,
            runAtOnce,
          )({
            ...handlers,
            close: () => {
              handlers.close()
              finished = true
            },
          }),
        increments: FALLBACK_INCREMENTS,
        now: () => 0,
      },
      session.receive,
    )
    const counts = { 'BTC-USD': 0, 'ETH-USD': 0 }
    const last = { 'BTC-USD': 0, 'ETH-USD': 0 }
    const pull = () => {
      const update = session.takeFrameUpdate()
      for (const market of ['BTC-USD', 'ETH-USD'] as const) {
        const change = update?.markets[market]
        counts[market] += change?.trades.length ?? 0
        if (change?.lastPrice !== undefined) last[market] = change.lastPrice
      }
    }
    while (!finished) {
      await Promise.resolve()
      pull()
    }
    // Counted in the fixture with grep; the last prices are its last BTC-USD and ETH-USD Trades.
    expect(counts).toEqual({ 'BTC-USD': 503, 'ETH-USD': 333 })
    expect(last).toEqual({ 'BTC-USD': 5696656, 'ETH-USD': 159716 })
  })
})
