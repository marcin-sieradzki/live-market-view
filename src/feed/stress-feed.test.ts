import { describe, expect, it } from 'vitest'
import type { MarketEvent } from './events.ts'
import { FALLBACK_INCREMENTS } from './increments.ts'
import { connectStress, type StressFeedSource } from './stress-feed.ts'
import { fakeTimers } from './test-fakes.ts'

const T0 = 1_796_280_480_000

const trade = (id: number, at: number): MarketEvent => ({
  kind: 'trade',
  seq: 0,
  receivedAt: T0 + at,
  market: 'BTC-USD',
  tradeId: String(id),
  price: 5_000_000,
  size: 10,
  side: 'buy',
  time: T0 + at - 40,
})

const SOURCE: StressFeedSource = {
  messages: [
    {
      at: 0,
      events: [
        {
          kind: 'book',
          seq: 9,
          receivedAt: T0,
          market: 'BTC-USD',
          snapshot: true,
          bids: [4_999_990, 5],
          asks: [5_000_010, 7],
        },
      ],
    },
    { at: 100, events: [trade(500, 100)] },
    { at: 400, events: [trade(501, 400), trade(502, 400)] },
  ],
  period: 500,
  increments: FALLBACK_INCREMENTS,
}

/** One Stress connection; the log reads `<sequence_num>@<ms on the clock>` and trade ids and times. */
function play(load: { value: number }) {
  const timers = fakeTimers()
  const log: string[] = []
  const trades: string[] = []
  const feed = connectStress(SOURCE, {
    schedule: timers.schedule,
    now: timers.now,
    load: load.value,
  })
  const connect = feed.connect
  const open = () =>
    connect({
      open: () => log.push('open'),
      message: (text) => {
        const message = JSON.parse(text)
        log.push(`${message.sequence_num}@${timers.now()}`)
        for (const t of message.events[0]?.trades ?? []) {
          trades.push(`${t.trade_id} ${Date.parse(t.time) - T0}`)
        }
      },
      close: () => log.push('close'),
    })
  return { timers, log, trades, open, setLoad: feed.setLoad }
}

describe('the Stress Feed', () => {
  it('plays each recorded message as raw Feed text at its recorded pace at x1', () => {
    const f = play({ value: 1 })
    f.open()
    f.timers.advance(0)
    expect(f.log).toEqual(['open', '0@0'])
    f.timers.advance(399)
    expect(f.log).toEqual(['open', '0@0', '1@100'])
    f.timers.advance(1)
    expect(f.log).toEqual(['open', '0@0', '1@100', '2@400'])
  })

  it('plays ten times as many messages a second at x10', () => {
    const f = play({ value: 10 })
    f.open()
    f.timers.advance(40)
    expect(f.log).toEqual(['open', '0@0', '1@10', '2@40'])
  })

  it('plays the Recording again and again, numbering on and moving Trades forward', () => {
    const f = play({ value: 1 })
    f.open()
    f.timers.advance(1000)
    expect(f.log).toEqual(['open', '0@0', '1@100', '2@400', '3@500', '4@600', '5@900', '6@1000'])
    // Each pass raises the trade ids past the last pass and moves exchange time on by its length.
    expect(f.trades).toEqual(['500 60', '501 360', '502 360', '503 560', '504 860', '505 860'])
  })

  it('changes pace from the moment the load changes', () => {
    const load = { value: 1 }
    const f = play(load)
    f.open()
    f.timers.advance(50)
    f.setLoad(50)
    // 50 ms at x1; then the 50 recorded ms left to the second message take 1 ms at x50, and the
    // 300 to the third 6 ms.
    f.timers.advance(7)
    expect(f.log).toEqual(['open', '0@0', '1@51', '2@57'])
  })

  it('starts a new connection from the first message, as a reconnect gets fresh snapshots', () => {
    const f = play({ value: 1 })
    const first = f.open()
    f.timers.advance(150)
    first.close()
    f.open()
    f.timers.advance(0)
    expect(f.log).toEqual(['open', '0@0', '1@100', 'close', 'open', '0@150'])
  })
})
