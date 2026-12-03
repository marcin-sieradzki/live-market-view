import { describe, expect, it } from 'vitest'
import { createFrameMetrics, recordFrame, sampleAt, type FrameMetrics } from './metrics.ts'

interface Clocked {
  metrics: FrameMetrics
  time: number
}

/** Records `frames` Frames `delta` ms apart, each with the given script time and messages. */
function run(metrics: Clocked, frames: number, delta: number, scriptMs = 0, messages = 0) {
  for (let i = 0; i < frames; i += 1) {
    metrics.time += delta
    recordFrame(metrics.metrics, metrics.time, scriptMs, messages)
  }
}

function start(size = 120): Clocked {
  const m = { metrics: createFrameMetrics(size), time: 1000 }
  recordFrame(m.metrics, m.time, 0, 0)
  return m
}

describe('frame metrics', () => {
  it('reads 50 FPS and 20 ms frames from Frames 20 ms apart', () => {
    const m = start()
    run(m, 60, 20, 3)
    expect(m.metrics.fps).toBeCloseTo(50)
    expect(m.metrics.frameMs).toBeCloseTo(20)
    expect(m.metrics.scriptMs).toBeCloseTo(3)
  })

  it('takes no frame time from the first Frame, which has nothing before it', () => {
    const metrics = createFrameMetrics(120)
    recordFrame(metrics, 5000, 2, 7)
    expect(metrics.frames).toBe(0)
    expect(metrics.fps).toBe(0)
  })

  it('reads Feed messages per second over the Frames it keeps', () => {
    const m = start()
    run(m, 100, 10, 0, 5)
    expect(m.metrics.messagesPerSecond).toBeCloseTo(500)
  })

  it('counts messages per paint only over the Frames that brought messages', () => {
    const m = start()
    run(m, 10, 16, 0, 6)
    run(m, 30, 16, 0, 0)
    expect(m.metrics.messagesPerPaint).toBeCloseTo(6)
  })

  it('counts each paint when Stress mode paints per message, not one per Frame', () => {
    const m = start()
    // About 3 messages a Frame, each painted as it came.
    for (let i = 0; i < 60; i += 1) {
      m.time += 13
      recordFrame(m.metrics, m.time, 0, 3, 3)
    }
    expect(m.metrics.messagesPerPaint).toBeCloseTo(1)
    // A Frame that painted nothing still adds its messages, as painting per Frame drops none.
    m.time += 13
    recordFrame(m.metrics, m.time, 0, 2, 1)
    expect(m.metrics.messagesPerPaint).toBeCloseTo(182 / 181)
  })

  it('forgets paints counted per message once their Frames are older than the last `size`', () => {
    const m = start(10)
    for (let i = 0; i < 10; i += 1) {
      m.time += 16
      recordFrame(m.metrics, m.time, 0, 4, 4)
    }
    run(m, 10, 16, 0, 4)
    expect(m.metrics.messagesPerPaint).toBeCloseTo(4)
  })

  it('forgets Frames older than the last `size`', () => {
    const m = start(120)
    run(m, 120, 100, 9, 1)
    run(m, 120, 10, 1, 0)
    expect(m.metrics.fps).toBeCloseTo(100)
    expect(m.metrics.scriptMs).toBeCloseTo(1)
    expect(m.metrics.messagesPerSecond).toBe(0)
    expect(m.metrics.messagesPerPaint).toBe(0)
  })

  it('gives samples oldest first for the sparklines', () => {
    const m = start(4)
    for (const delta of [10, 20, 30, 40, 50, 60]) run(m, 1, delta)
    const deltas = [0, 1, 2, 3].map((i) => sampleAt(m.metrics, m.metrics.frameDeltas, i))
    expect(deltas).toEqual([30, 40, 50, 60])
  })
})
