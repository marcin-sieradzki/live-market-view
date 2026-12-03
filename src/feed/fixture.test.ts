import { describe, expect, it } from 'vitest'
import { connectFixture, type FixtureOptions } from './fixture.ts'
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
        for (const trade of message.events[0]?.trades ?? []) tradeTimes.push(trade.time)
      },
      close: () => log.push('close'),
    })
  return { timers, log, tradeTimes, open }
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
