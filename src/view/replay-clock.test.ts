import { describe, expect, it } from 'vitest'
import { createReplayClock } from './replay-clock.ts'

const clock = (playhead: number) => ({
  source: 'replay' as const,
  playing: true,
  speed: 5,
  start: 0,
  end: 300_000,
  playhead,
})

describe('the Playhead as the scrubber gets it', () => {
  it('reaches the scrubber at most four times a second however often the Frame update moves it', () => {
    const replayClock = createReplayClock()
    let seen = 0
    replayClock.subscribe(() => (seen += 1))
    // 60 Frames a second for 2 seconds, each moving the Playhead.
    for (let frame = 0; frame <= 120; frame += 1) {
      replayClock.publish(clock(frame * 83), (frame * 1000) / 60)
    }
    expect(seen).toBe(9)
    expect(replayClock.get()?.playhead).toBe(120 * 83)
  })

  it('passes a change of source or a seek on at once', () => {
    const replayClock = createReplayClock()
    let seen = 0
    replayClock.subscribe(() => (seen += 1))
    replayClock.publish(clock(10), 0)
    replayClock.publish(clock(5000), 16, true)
    expect(seen).toBe(2)
    expect(replayClock.get()?.playhead).toBe(5000)
  })
})
