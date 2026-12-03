import { describe, expect, it } from 'vitest'
import { connectFixture, fixtureExchange, type FixtureOptions } from './fixture.ts'
import { fakeTimers } from './test-fakes.ts'

const RECORDING = [
  '1000\t{"channel":"heartbeats","sequence_num":0,"events":[]}',
  '1250\t{"channel":"market_trades","timestamp":"2026-12-03T06:48:06.745438562Z","sequence_num":1,"events":[{"type":"update","trades":[{"product_id":"BTC-USD","trade_id":"1","price":"1.00","size":"1","time":"2026-12-03T06:48:06.637Z","side":"SELL"}]}]}',
  '2000\t{"channel":"heartbeats","sequence_num":2,"events":[]}',
].join('\n')

/** One fixture connection; the log reads `open`, `close` or `<sequence_num>@<ms on the clock>`. */
function play(options: Omit<FixtureOptions, 'schedule' | 'now'> = {}) {
  const timers = fakeTimers()
  const log: string[] = []
  const tradeTimes: string[] = []
  const tradeIds: string[] = []
  const connect = connectFixture(RECORDING, {
    schedule: timers.schedule,
    now: timers.now,
    ...options,
  })
  const open = () =>
    connect({
      open: () => log.push('open'),
      message: (text) => {
        const message = JSON.parse(text)
        log.push(`${message.sequence_num}@${timers.now()}`)
        for (const trade of message.events[0]?.trades ?? []) {
          tradeTimes.push(trade.time)
          tradeIds.push(trade.trade_id)
        }
      },
      close: () => log.push('close'),
    })
  return { timers, log, tradeTimes, tradeIds, open }
}

describe('the fixture Feed', () => {
  it('opens, plays each recorded message at its recorded pace, then closes', () => {
    const f = play()
    f.open()
    f.timers.advance(0)
    expect(f.log).toEqual(['open', '0@0'])
    f.timers.advance(249)
    expect(f.log).toEqual(['open', '0@0'])
    f.timers.advance(1)
    expect(f.log).toEqual(['open', '0@0', '1@250'])
    f.timers.advance(750)
    expect(f.log).toEqual(['open', '0@0', '1@250', '2@1000', 'close'])
  })

  it('stops playing once closed', () => {
    const f = play()
    const connection = f.open()
    f.timers.advance(0)
    connection.close()
    f.timers.advance(5000)
    expect(f.log).toEqual(['open', '0@0', 'close'])
  })

  it('loops a second after its end, numbering on and moving exchange times forward', () => {
    const f = play({ loop: true })
    f.open()
    f.timers.advance(4000)
    expect(f.log).toEqual([
      'open',
      '0@0',
      '1@250',
      '2@1000',
      '3@2000',
      '4@2250',
      '5@3000',
      '6@4000',
    ])
    expect(f.tradeTimes).toEqual(['2026-12-03T06:48:06.637Z', '2026-12-03T06:48:08.637Z'])
  })

  it('sends the recent-Trades snapshot only at the top of a connection, never on a loop', () => {
    const timers = fakeTimers()
    const kinds: string[] = []
    connectFixture(
      [
        '0\t{"channel":"market_trades","sequence_num":0,"events":[{"type":"snapshot","trades":[]}]}',
        '500\t{"channel":"heartbeats","sequence_num":1,"events":[]}',
      ].join('\n'),
      { schedule: timers.schedule, now: timers.now, loop: true },
    )({
      open: () => {},
      message: (text) => {
        const message = JSON.parse(text)
        kinds.push(`${message.channel}:${message.sequence_num}`)
      },
      close: () => {},
    })
    // Loops come 1.5 s apart: the file's 0.5 s plus the 1 s pause.
    timers.advance(3500)
    expect(kinds).toEqual(['market_trades:0', 'heartbeats:1', 'heartbeats:2', 'heartbeats:3'])
  })

  it('gives every Trade of a loop or a new connection a new, higher id, so none is taken for a repeat', () => {
    const f = play({ loop: true })
    const first = f.open()
    f.timers.advance(2500)
    first.close()
    f.open()
    f.timers.advance(500)
    expect(f.tradeIds).toEqual(['1', '2', '3'])
  })

  it('skips one sequence number, once, at `gapAt` seconds into the fixture', () => {
    const f = play({ loop: true, gapAt: 1 })
    f.open()
    f.timers.advance(4000)
    expect(f.log).toEqual([
      'open',
      '0@0',
      '1@250',
      '3@1000',
      '4@2000',
      '5@2250',
      '6@3000',
      '7@4000',
    ])
  })

  it('falls silent without closing at `silenceAt` seconds into the fixture', () => {
    const f = play({ loop: true, silenceAt: 1 })
    f.open()
    f.timers.advance(10_000)
    expect(f.log).toEqual(['open', '0@0', '1@250'])
  })

  it('starts a new connection from the top with sequence 0, at the fixture’s current time, and skips or silences nothing again', () => {
    const f = play({ loop: true, gapAt: 0.1, silenceAt: 1 })
    const first = f.open()
    f.timers.advance(1500)
    first.close()
    f.log.length = 0
    f.tradeTimes.length = 0
    f.open()
    f.timers.advance(1000)
    expect(f.log).toEqual(['open', '0@1500', '1@1750', '2@2500'])
    expect(f.tradeTimes).toEqual(['2026-12-03T06:48:08.137Z'])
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
