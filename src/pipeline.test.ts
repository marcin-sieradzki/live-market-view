import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/coinbase-60s.ndjson?raw'
import candlesFixture from '../fixtures/coinbase-candles-1m.json?raw'
import { BACKFILL_PAGES, loadBackfill } from './feed/backfill.ts'
import { parseMessage } from './feed/coinbase.ts'
import { startFeed } from './feed/feed.ts'
import { connectFixture, fixtureExchange, type Schedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS } from './feed/increments.ts'
import { bestAsk, bestBid, topLevels } from './market/book.ts'
import { applyEvent, createMarketState } from './market/market-state.ts'
import type { Candle } from './market/market-state.ts'
import type { FrameUpdate } from './session/frame-update.ts'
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
      const update = session.takeFrameUpdate({ market: 'BTC-USD', panel: 'trades' })
      for (const market of ['BTC-USD', 'ETH-USD'] as const) {
        const change = update?.markets[market]
        counts[market] += change?.trades?.length ?? 0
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
      const { bids, asks } = book.markets[market]!.book
      expect(bids.prices.length).toBeGreaterThan(16)
      expect(bestBid(book.markets[market]!.book)!.price).toBeLessThan(
        bestAsk(book.markets[market]!.book)!.price,
      )
      expect(rows[market].bids).toEqual(topLevels(bids, 16).map((l) => [l.price, l.size]))
      expect(rows[market].asks).toEqual(topLevels(asks, 16).map((l) => [l.price, l.size]))
    }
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

describe('Frame updates during Replay', () => {
  it('add up to the same Candles, volume included, as live shows for the same events', () => {
    let now = 0
    const session = createSession({ now: () => now })
    const liveCandles = new Map<string, Candle>()
    const merge = (into: Map<string, Candle>, update: FrameUpdate | null) => {
      if (update?.reset) into.clear()
      for (const [interval, candles] of Object.entries(update?.markets['BTC-USD']?.candles ?? {})) {
        for (const candle of candles) into.set(`${interval} ${candle.start}`, candle)
      }
    }
    let first = 0
    for (const line of fixture.split('\n')) {
      const tab = line.indexOf('\t')
      if (tab < 0) continue
      now = Number(line.slice(0, tab))
      first ||= now
      for (const event of parseMessage(line.slice(tab + 1), now, FALLBACK_INCREMENTS)) {
        session.receive(event)
      }
      if (now - first > 30_000) break
      merge(liveCandles, session.takeFrameUpdate())
    }
    merge(liveCandles, session.takeFrameUpdate())
    session.command({ do: 'enter' })
    const replayCandles = new Map<string, Candle>()
    // Frames 16 ms apart at 5x, until Replay reaches now and goes back to live.
    for (let frame = 0; frame < 2000; frame += 1) {
      const update = session.takeFrameUpdate()
      if (update?.clock?.source === 'live') break
      merge(replayCandles, update)
      now += 16
    }
    expect(replayCandles.size).toBe(liveCandles.size)
    expect([...replayCandles.entries()].sort()).toEqual([...liveCandles.entries()].sort())
  })
})

describe('a millisecond of Trades, from the adapter into market state', () => {
  it('takes every Trade of a batch Coinbase lists newest first, none dropped as already seen', () => {
    const trade = (id: string, time: string, price: string, size: string) => ({
      product_id: 'BTC-USD',
      trade_id: id,
      price,
      size,
      time,
      side: 'SELL',
    })
    const message = JSON.stringify({
      channel: 'market_trades',
      timestamp: '2026-12-03T06:48:07.000000000Z',
      sequence_num: 4,
      events: [
        {
          type: 'update',
          trades: [
            trade('103', '2026-12-03T06:48:06.637900Z', '56962.00', '0.003'),
            trade('102', '2026-12-03T06:48:06.637500Z', '56961.00', '0.002'),
            trade('101', '2026-12-03T06:48:06.637100Z', '56958.00', '0.001'),
          ],
        },
      ],
    })
    const state = createMarketState()
    for (const event of parseMessage(message, 0, FALLBACK_INCREMENTS)) applyEvent(state, event)
    const btc = state.markets['BTC-USD']!
    expect(btc.stats).toEqual({ open: 5695800, high: 5696200, low: 5695800, volume: 600000 })
    expect(btc.trades.total).toBe(3)
    expect(btc.lastPrice).toBe(5696200)
  })
})
