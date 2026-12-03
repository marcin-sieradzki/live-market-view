/**
 * The chart's view: which stretch of time it shows. View state, not market state: it lives on the
 * main thread beside the canvases and changes only when a person pans or zooms (ADR 0012). Every
 * function is pure and returns the same object when nothing changed, so the base canvas can tell a
 * new view by identity.
 */

/** Empty slots right of the newest Candle, so the live dot has room. */
export const RIGHT_SLOTS = 3
/** CSS pixels per slot until a person zooms. */
export const SLOT_PX = 9
export const MIN_SPAN = 12
/** Above the Candles the main thread keeps per Interval (candle-mirror.ts), so All shows them all. */
export const MAX_SPAN = 5000

export interface ChartView {
  /** Interval slots across the plot; null until a person zooms, meaning as many 9 px slots as fit. */
  span: number | null
  /** At Latest: the view follows new Candles. Otherwise `end` holds the time at the right edge. */
  follow: boolean
  end: number
}

/** The Candles there are to show: starts of the oldest and the newest, and the Interval, in ms. */
export interface Extent {
  oldest: number
  newest: number
  interval: number
}

/** The stretch of time on the plot: its left edge in ms and its width in Interval slots. */
export interface Range {
  start: number
  slots: number
}

export function createChartView(): ChartView {
  return { span: null, follow: true, end: 0 }
}

function spanOf(view: ChartView, plotW: number): number {
  return view.span ?? Math.max(4, Math.floor(plotW / SLOT_PX))
}

const latestEnd = (e: Extent) => e.newest + (RIGHT_SLOTS + 1) * e.interval

/** The right edge, kept between half a plot past the oldest Candle and Latest. */
function clampedEnd(view: ChartView, e: Extent, span: number): number {
  const max = latestEnd(e)
  if (view.follow) return max
  const min = e.oldest + (span * e.interval) / 2
  return Math.max(Math.min(view.end, max), Math.min(min, max))
}

export function rangeOf(view: ChartView, e: Extent, plotW: number): Range {
  const slots = spanOf(view, plotW)
  return { start: clampedEnd(view, e, slots) - slots * e.interval, slots }
}

/** A view ending at `end`, which follows again once it reaches Latest. */
function ending(span: number | null, end: number, e: Extent): ChartView {
  const s = span ?? 0
  const min = e.oldest + (s * e.interval) / 2
  if (end >= latestEnd(e)) return { span, follow: true, end: 0 }
  return { span, follow: false, end: Math.max(end, min) }
}

/** The view dragged `dx` CSS pixels to the right (which shows earlier Candles). */
export function panBy(view: ChartView, e: Extent, plotW: number, dx: number): ChartView {
  if (dx === 0) return view
  const { start, slots } = rangeOf(view, e, plotW)
  const end = start + slots * e.interval - (dx / plotW) * slots * e.interval
  return ending(slots, end, e)
}

/**
 * The view zoomed by `factor` (below 1 zooms in) around the point `at` of the plot, from 0 at its
 * left edge to 1 at its right edge; the time under that point stays there.
 */
export function zoomAt(
  view: ChartView,
  e: Extent,
  plotW: number,
  factor: number,
  at: number,
): ChartView {
  const { start, slots } = rangeOf(view, e, plotW)
  const span = Math.min(MAX_SPAN, Math.max(MIN_SPAN, slots * factor))
  if (span === slots) return view
  const anchor = start + at * slots * e.interval
  return ending(span, anchor + (1 - at) * span * e.interval, e)
}

/** Two fingers' x positions on the plot, in CSS pixels from its left edge. */
export type Fingers = readonly [number, number]

/**
 * The view as two fingers moved from `from` to `to` show it, starting from `view`: the span scales
 * by how much the gap between them changed, and the time under their first midpoint follows the
 * midpoint, so one gesture both zooms and pans.
 */
export function pinch(
  view: ChartView,
  e: Extent,
  plotW: number,
  from: Fingers,
  to: Fingers,
): ChartView {
  const gapFrom = Math.abs(from[1] - from[0])
  const gapTo = Math.abs(to[1] - to[0])
  const midFrom = (from[0] + from[1]) / 2
  const midTo = (to[0] + to[1]) / 2
  if (midFrom === midTo && gapFrom === gapTo) return view
  const { start, slots } = rangeOf(view, e, plotW)
  const scale = gapFrom > 0 && gapTo > 0 ? gapFrom / gapTo : 1
  const span = Math.min(MAX_SPAN, Math.max(MIN_SPAN, slots * scale))
  const anchor = start + (midFrom / plotW) * slots * e.interval
  return ending(span, anchor + (1 - midTo / plotW) * span * e.interval, e)
}

/** Every Candle, from the oldest to Latest. */
export function showAll(e: Extent): ChartView {
  const slots = (latestEnd(e) - e.oldest) / e.interval
  return { span: Math.min(MAX_SPAN, Math.max(MIN_SPAN, slots)), follow: true, end: 0 }
}

/** The view moved just enough to show the Candle starting at `time`, one slot in from an edge. */
export function reveal(view: ChartView, e: Extent, plotW: number, time: number): ChartView {
  const { start, slots } = rangeOf(view, e, plotW)
  const end = start + slots * e.interval
  if (time < start) return ending(slots, time - e.interval + slots * e.interval, e)
  if (time + e.interval > end) return ending(slots, time + 2 * e.interval, e)
  return view
}

/** The start of the Candle slot under `x` CSS pixels from the plot's left edge. */
export function candleAt(range: Range, interval: number, plotW: number, x: number): number {
  const time = range.start + (x / plotW) * range.slots * interval
  return Math.floor(time / interval) * interval
}
