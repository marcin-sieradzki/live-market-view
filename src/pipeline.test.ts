import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/coinbase-60s.ndjson?raw'
import { parseMessage } from './feed/coinbase.ts'
import { startFeed } from './feed/feed.ts'
import { connectFixture, type Schedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS } from './feed/increments.ts'
import { bestAsk, bestBid, topLevels } from './market/book.ts'
import { applyEvent, createMarketState } from './market/market-state.ts'
import { createSession } from './session/session.ts'

const runAtOnce: Schedule = (run) => {
  queueMicrotask(run)
  return () => {}
}

/** The adapter's watchdog and reconnect never fire: the fixture plays at once, then ends. */
const never: Schedule = () => () => {}

describe('the fixture Recording, from the Feed through the Session', () => {
  it('ends with each Market’s last price at its last Trade and its Book rows at the top 16, each sent once', async () => {
    const session = createSession()
    let finished = false
    startFeed(
      {
        connect: (handlers) =>
          connectFixture(fixture, { schedule: runAtOnce, now: () => 0 })({
            ...handlers,
            close: () => {
              handlers.close()
              finished = true
            },
          }),
        increments: FALLBACK_INCREMENTS,
        now: () => 0,
        schedule: never,
        random: () => 0,
      },
      session.receive,
    )
    const counts = { 'BTC-USD': 0, 'ETH-USD': 0 }
    const rows = {
      'BTC-USD': { bids: [] as number[][], asks: [] as number[][] },
      'ETH-USD': { bids: [] as number[][], asks: [] as number[][] },
    }
    const last = { 'BTC-USD': 0, 'ETH-USD': 0 }
    const pull = () => {
      const update = session.takeFrameUpdate()
      for (const market of ['BTC-USD', 'ETH-USD'] as const) {
        const change = update?.markets[market]
        counts[market] += change?.trades.length ?? 0
        if (change?.lastPrice !== undefined) last[market] = change.lastPrice
        for (const side of ['bids', 'asks'] as const) {
          for (const r of change?.book?.[side] ?? []) rows[market][side][r.row] = [r.price, r.size]
        }
      }
    }
    while (!finished) {
      await Promise.resolve()
      pull()
    }
    // Counted in the fixture with grep; the last prices are its last BTC-USD and ETH-USD Trades.
    expect(counts).toEqual({ 'BTC-USD': 503, 'ETH-USD': 333 })
    expect(last).toEqual({ 'BTC-USD': 5696656, 'ETH-USD': 159716 })

    // The rows built from changed rows alone match the Book built straight from the fixture.
    const book = createMarketState()
    for (const line of fixture.trim().split('\n')) {
      for (const event of parseMessage(line.split('\t')[1]!, 0, FALLBACK_INCREMENTS)) {
        applyEvent(book, event)
      }
    }
    for (const market of ['BTC-USD', 'ETH-USD'] as const) {
      const { bids, asks } = book.markets[market].book
      expect(bids.prices.length).toBeGreaterThan(16)
      expect(bestBid(book.markets[market].book)!.price).toBeLessThan(
        bestAsk(book.markets[market].book)!.price,
      )
      expect(rows[market].bids).toEqual(topLevels(bids, 16).map((l) => [l.price, l.size]))
      expect(rows[market].asks).toEqual(topLevels(asks, 16).map((l) => [l.price, l.size]))
    }
  })
})
