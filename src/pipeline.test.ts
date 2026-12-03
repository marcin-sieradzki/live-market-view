import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/coinbase-60s.ndjson?raw'
import candlesFixture from '../fixtures/coinbase-candles-1m.json?raw'
import { BACKFILL_PAGES, loadBackfill } from './feed/backfill.ts'
import { startFeed } from './feed/feed.ts'
import { connectFixture, fixtureExchange, type Schedule } from './feed/fixture.ts'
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

describe('the fixture backfill, from the Exchange API stand-in through the Session', () => {
  it('opens the chart with thousands of 1m Candles, sent once, oldest first', async () => {
    const session = createSession()
    await Promise.all(
      (['BTC-USD', 'ETH-USD'] as const).map((market) =>
        loadBackfill({
          market,
          increments: FALLBACK_INCREMENTS[market],
          pages: BACKFILL_PAGES,
          fetcher: fixtureExchange(candlesFixture),
          now: () => 0,
          onEvent: session.receive,
        }),
      ),
    )
    const btc = session.takeFrameUpdate()?.markets['BTC-USD']?.candles?.['1m'] ?? []
    // The fixture holds 3,000 rows per Market, newest at 06:48 closing at 56,962.43.
    expect(btc).toHaveLength(3000)
    expect(btc.at(-1)).toMatchObject({ start: Date.UTC(2026, 11, 3, 6, 48), close: 5696243 })
    expect(btc[0]?.start).toBe(Date.UTC(2026, 11, 3, 6, 48) - 2999 * 60_000)
    expect(session.takeFrameUpdate()).toBeNull()
  })
})
