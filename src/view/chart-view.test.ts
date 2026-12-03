import { describe, expect, it } from 'vitest'
import {
  MAX_SPAN,
  MIN_SPAN,
  candleAt,
  createChartView,
  panBy,
  pinch,
  rangeOf,
  reveal,
  showAll,
  zoomAt,
  type Extent,
} from './chart-view.ts'

const MIN = 60_000
/** 100 one-minute Candles starting at minute 0; a 900 px plot fits 100 of the default 9 px slots. */
const extent: Extent = { oldest: 0, newest: 99 * MIN, interval: MIN }
const W = 900

describe('chart view', () => {
  it('starts at Latest: the newest Candle with 3 empty slots after it', () => {
    expect(rangeOf(createChartView(), extent, W)).toEqual({ start: 3 * MIN, slots: 100 })
  })

  it('follows new Candles while at Latest', () => {
    const later = { ...extent, newest: 119 * MIN }
    expect(rangeOf(createChartView(), later, W).start).toBe(23 * MIN)
  })

  it('pans back by the dragged distance and then stays put as Candles arrive', () => {
    const view = panBy(createChartView(), extent, W, 450)
    expect(view.follow).toBe(false)
    expect(rangeOf(view, extent, W)).toEqual({ start: -47 * MIN, slots: 100 })
    const later = { ...extent, newest: 119 * MIN }
    expect(rangeOf(view, later, W).start).toBe(-47 * MIN)
  })

  it('returns to following when panned forward past the latest Candle', () => {
    const back = panBy(createChartView(), extent, W, 450)
    const forward = panBy(back, extent, W, -900)
    expect(forward.follow).toBe(true)
    expect(rangeOf(forward, extent, W).start).toBe(3 * MIN)
  })

  it('stops panning back once only half the plot holds Candles', () => {
    const view = panBy(createChartView(), extent, W, 100_000)
    expect(rangeOf(view, extent, W)).toEqual({ start: -50 * MIN, slots: 100 })
  })

  it('zooms in around a point, keeping the time under it in place', () => {
    // The plot's middle is minute 53; after halving the span it is still in the middle.
    const view = zoomAt(createChartView(), extent, W, 0.5, 0.5)
    expect(view.follow).toBe(false)
    expect(rangeOf(view, extent, W)).toEqual({ start: 28 * MIN, slots: 50 })
  })

  it('keeps following when zoomed around the right edge', () => {
    const view = zoomAt(createChartView(), extent, W, 0.5, 1)
    expect(view.follow).toBe(true)
    expect(rangeOf(view, extent, W)).toEqual({ start: 53 * MIN, slots: 50 })
  })

  it('snaps back to following when zooming out reaches the latest Candle', () => {
    const zoomedIn = zoomAt(createChartView(), extent, W, 0.5, 0.5)
    const out = zoomAt(zoomedIn, extent, W, 2, 0.5)
    expect(out.follow).toBe(true)
  })

  it('zooms no further than its limits and leaves the view as it was there', () => {
    let view = createChartView()
    for (let i = 0; i < 40; i += 1) view = zoomAt(view, extent, W, 0.5, 1)
    expect(rangeOf(view, extent, W).slots).toBe(MIN_SPAN)
    expect(zoomAt(view, extent, W, 0.5, 1)).toBe(view)
    for (let i = 0; i < 40; i += 1) view = zoomAt(view, extent, W, 2, 1)
    expect(rangeOf(view, extent, W).slots).toBe(MAX_SPAN)
  })

  it('shows All Candles from the oldest to Latest', () => {
    const view = showAll(extent)
    expect(view.follow).toBe(true)
    expect(rangeOf(view, extent, W)).toEqual({ start: 0, slots: 103 })
  })

  it('scrolls a Candle left of the view into it, one slot from the edge', () => {
    const view = reveal(createChartView(), extent, W, 1 * MIN)
    expect(view.follow).toBe(false)
    expect(rangeOf(view, extent, W).start).toBe(0)
  })

  it('leaves the view alone when the Candle is already in it', () => {
    const view = createChartView()
    expect(reveal(view, extent, W, 50 * MIN)).toBe(view)
  })

  it('finds the Candle start under a point of the plot', () => {
    const range = rangeOf(createChartView(), extent, W)
    expect(candleAt(range, MIN, W, 0)).toBe(3 * MIN)
    expect(candleAt(range, MIN, W, 8.9)).toBe(3 * MIN)
    expect(candleAt(range, MIN, W, 9)).toBe(4 * MIN)
    expect(candleAt(range, MIN, W, 899)).toBe(102 * MIN)
  })

  it('pinch-zooms around the midpoint of two fingers spread twice as far apart', () => {
    // Fingers at 400 and 500 (midpoint 450, minute 53) move to 350 and 550: the span halves.
    const view = pinch(createChartView(), extent, W, [400, 500], [350, 550])
    expect(view.follow).toBe(false)
    expect(rangeOf(view, extent, W)).toEqual({ start: 28 * MIN, slots: 50 })
  })

  it('pans with two fingers by the distance their midpoint moved', () => {
    const view = pinch(createChartView(), extent, W, [400, 500], [850, 950])
    expect(rangeOf(view, extent, W)).toEqual({ start: -47 * MIN, slots: 100 })
  })

  it('keeps the time under the first midpoint under the new one while zooming and panning', () => {
    // Minute 53 starts under x 450; spread around x 225 it sits there with half the span.
    const view = pinch(createChartView(), extent, W, [400, 500], [125, 325])
    expect(rangeOf(view, extent, W)).toEqual({ start: 40.5 * MIN, slots: 50 })
  })

  it('keeps following when a pinch leaves Latest in view', () => {
    // Minute 97.4 sits under x 850; spread around x 790 the view would pass Latest, so it follows.
    const view = pinch(createChartView(), extent, W, [800, 900], [690, 890])
    expect(view.follow).toBe(true)
    expect(rangeOf(view, extent, W)).toEqual({ start: 53 * MIN, slots: 50 })
  })

  it('pinches no further than the zoom limits', () => {
    const view = pinch(createChartView(), extent, W, [449, 451], [0, 900])
    expect(rangeOf(view, extent, W).slots).toBe(MIN_SPAN)
  })

  it('leaves the view as it was when the fingers have not moved', () => {
    const view = createChartView()
    expect(pinch(view, extent, W, [400, 500], [400, 500])).toBe(view)
  })
})
