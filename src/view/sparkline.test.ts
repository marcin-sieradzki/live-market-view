import { describe, expect, it } from 'vitest'
import { extendLine, sparkPath } from './sparkline.ts'

describe('a picker row’s 1-hour line (ADR 0018)', () => {
  it('draws the closes across the box, highest at the top', () => {
    expect(sparkPath([10, 20, 15], 60, 20)).toBe('M0 20L30 0L60 10')
  })

  it('draws nothing without two points, as when the Candle fetch failed', () => {
    expect(sparkPath([], 60, 20)).toBe('')
    expect(sparkPath([5], 60, 20)).toBe('')
  })

  it('draws a flat line through the middle when the price never moved', () => {
    expect(sparkPath([7, 7], 60, 20)).toBe('M0 10L60 10')
  })

  it('extends from ticker prices: the last point moves, and each minute adds one, keeping 60', () => {
    const line = { closes: Array.from({ length: 60 }, (_, i) => i), minute: 100 }
    expect(extendLine(line, 999, 100).slice(-2)).toEqual([59, 999])
    expect(line.closes).toHaveLength(60)
    extendLine(line, 1000, 101)
    expect(line.closes.slice(-2)).toEqual([59, 999])
    expect(line.closes[0]).toBe(1)
    expect(line.minute).toBe(101)
  })

  it('stays empty when the Candles never came', () => {
    const line = { closes: [], minute: 100 }
    expect(extendLine(line, 5, 100)).toEqual([])
    expect(extendLine(line, 6, 103)).toEqual([])
  })
})
