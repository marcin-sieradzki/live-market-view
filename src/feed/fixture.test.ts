import { describe, expect, it } from 'vitest'
import { connectFixture } from './fixture.ts'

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
