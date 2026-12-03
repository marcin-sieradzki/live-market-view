import { describe, expect, it } from 'vitest'
import { connectFixture, fixtureExchange } from './fixture.ts'

const RECORDING = [
  '1000\t{"channel":"heartbeats","sequence_num":0,"events":[]}',
  '1250\t{"channel":"heartbeats","sequence_num":1,"events":[]}',
  '2000\t{"channel":"heartbeats","sequence_num":2,"events":[]}',
].join('\n')

function fakeTimers() {
  let now = 0
  let pending: { at: number; run: () => void }[] = []
  return {
    schedule(run: () => void, ms: number) {
      const timer = { at: now + ms, run }
      pending.push(timer)
      return () => {
        pending = pending.filter((t) => t !== timer)
      }
    },
    advance(ms: number) {
      const until = now + ms
      for (;;) {
        const next = pending.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0]
        if (!next) break
        pending = pending.filter((t) => t !== next)
        now = next.at
        next.run()
      }
      now = until
    },
  }
}

describe('the fixture Feed', () => {
  it('opens, plays each recorded message at its recorded pace, then closes', () => {
    const timers = fakeTimers()
    const log: string[] = []
    connectFixture(
      RECORDING,
      timers.schedule,
    )({
      open: () => log.push('open'),
      message: (text) => log.push(String(JSON.parse(text).sequence_num)),
      close: () => log.push('close'),
    })
    timers.advance(0)
    expect(log).toEqual(['open', '0'])
    timers.advance(249)
    expect(log).toEqual(['open', '0'])
    timers.advance(1)
    expect(log).toEqual(['open', '0', '1'])
    timers.advance(750)
    expect(log).toEqual(['open', '0', '1', '2', 'close'])
  })

  it('stops playing once closed', () => {
    const timers = fakeTimers()
    const log: string[] = []
    const connection = connectFixture(
      RECORDING,
      timers.schedule,
    )({
      open: () => log.push('open'),
      message: (text) => log.push(String(JSON.parse(text).sequence_num)),
      close: () => log.push('close'),
    })
    timers.advance(0)
    connection.close()
    timers.advance(5000)
    expect(log).toEqual(['open', '0', 'close'])
  })
})

describe('the fixture Exchange API', () => {
  const rows = Array.from({ length: 700 }, (_, i) => [7_000_000 - i * 60, 1, 2, 1, 2, 0.5])
  const api = fixtureExchange(JSON.stringify({ 'BTC-USD': rows, 'ETH-USD': [] }))
  const times = async (url: string) =>
    ((await (await api(url)).json()) as number[][]).map((row) => row[0])

  it('answers the candles endpoint like the real one: newest first, at most 300 rows', async () => {
    const page = await times(
      'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60',
    )
    expect(page).toHaveLength(300)
    expect(page[0]).toBe(7_000_000)
    expect(page.at(-1)).toBe(7_000_000 - 299 * 60)
  })

  it('keeps to start and end, both inclusive', async () => {
    const start = new Date((7_000_000 - 400 * 60) * 1000).toISOString()
    const end = new Date((7_000_000 - 398 * 60) * 1000).toISOString()
    const page = await times(
      `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=${start}&end=${end}`,
    )
    expect(page).toEqual([7_000_000 - 398 * 60, 7_000_000 - 399 * 60, 7_000_000 - 400 * 60])
  })

  it('answers 404 for anything else', async () => {
    expect((await api('https://api.exchange.coinbase.com/products/DOGE-USD/candles')).status).toBe(
      404,
    )
  })
})
