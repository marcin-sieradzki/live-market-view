import { describe, expect, it } from 'vitest'
import { candlesSince, hourCloses } from './trading-candles.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'

// Seam 7's input: the Exchange API's 1-minute Candles for the time the tab was closed.

const MINUTE = 60_000
/** 2026-12-03 06:00:00 UTC. */
const SAVED = Date.UTC(2026, 11, 3, 6)
const row = (ms: number, price: number) => [ms / 1000, price - 1, price + 1, price, price, 1]

/** A fake Exchange API with a Candle every minute from the save to `until`, newest first. */
function exchange(until: number, failAfter = Infinity) {
  const urls: URL[] = []
  const fetcher = (async (input: string) => {
    const url = new URL(input)
    urls.push(url)
    if (urls.length > failAfter) return new Response('{}', { status: 429 })
    const start = Date.parse(url.searchParams.get('start')!)
    const end = Date.parse(url.searchParams.get('end')!)
    const rows = []
    const last = Math.floor(Math.min(end, until) / MINUTE) * MINUTE
    for (let t = last; t >= start; t -= MINUTE) rows.push(row(t, 100))
    return new Response(JSON.stringify(rows))
  }) as typeof fetch
  return { urls, fetcher }
}

const btc = { market: 'BTC-USD', increments: FALLBACK_INCREMENTS['BTC-USD'] } as const

describe('Candles since the save', () => {
  it('pages forward from the save to now, 300 Candles a request, oldest first', async () => {
    const now = SAVED + 400 * MINUTE + 30_000
    const { urls, fetcher } = exchange(now)
    const got = await candlesSince({ ...btc, from: SAVED + 20_000, to: now, fetcher })
    expect(urls.map((url) => [url.searchParams.get('start'), url.searchParams.get('end')])).toEqual(
      [
        ['2026-12-03T06:00:00.000Z', '2026-12-03T10:59:00.000Z'],
        ['2026-12-03T11:00:00.000Z', '2026-12-03T15:59:00.000Z'],
      ],
    )
    expect(urls[0]!.pathname).toBe('/products/BTC-USD/candles')
    expect(urls[0]!.searchParams.get('granularity')).toBe('60')
    expect(got.complete).toBe(true)
    expect(got.candles).toHaveLength(401)
    expect(got.candles[0]).toMatchObject({ start: SAVED, open: 10000 })
    expect(got.candles.at(-1)!.start).toBe(SAVED + 400 * MINUTE)
  })

  it('keeps what came before a failed request, and says it is not complete', async () => {
    const now = SAVED + 700 * MINUTE
    const { fetcher } = exchange(now, 1)
    const got = await candlesSince({ ...btc, from: SAVED, to: now, fetcher })
    expect(got.complete).toBe(false)
    expect(got.candles).toHaveLength(300)
  })

  it('stops at its page cap, so a tab closed for weeks costs a bounded number of requests', async () => {
    const now = SAVED + 30 * 24 * 60 * MINUTE
    const { urls, fetcher } = exchange(now)
    const got = await candlesSince({ ...btc, from: SAVED, to: now, fetcher, pages: 3 })
    expect(urls).toHaveLength(3)
    expect(got.complete).toBe(false)
  })
})

describe('the Market picker’s last hour (ADR 0018)', () => {
  it('sends each Market’s 1-minute closes for the hour, and none for a failed request', async () => {
    const now = SAVED + 90 * MINUTE
    const ok = exchange(now).fetcher
    const fetcher = ((input: string) =>
      input.includes('/SOL-USD/')
        ? Promise.reject(new Error('offline'))
        : ok(input)) as typeof fetch
    const sent = new Map<string, number[]>()
    await new Promise<void>((done) => {
      hourCloses(FALLBACK_INCREMENTS, fetcher, now, (market, closes) => {
        sent.set(market, closes)
        if (sent.size === 10) done()
      })
    })
    expect(sent.get('SOL-USD')).toEqual([])
    expect(sent.get('BTC-USD')).toHaveLength(60)
    expect(new Set(sent.get('BTC-USD'))).toEqual(new Set([10_000]))
  })
})
