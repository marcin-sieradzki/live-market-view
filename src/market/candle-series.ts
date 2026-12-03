import type { Candle } from '../feed/events.ts'

export interface Building extends Candle {
  /** Exchange times of the Trades that set `open` and `close` (ADR 0013). */
  openTime: number
  closeTime: number
  /** From the exchange's REST backfill rather than this Session's Trades (ADR 0006). */
  backfilled: boolean
}

const EDITS_KEPT = 64

/**
 * One Market's Candles at one Interval, oldest first, in a fixed-size ring (ADR 0009). Candles are
 * keyed by their start time; Intervals with no Trades have no Candle.
 */
export interface CandleSeries {
  readonly interval: number
  readonly capacity: number
  items: (Building | undefined)[]
  head: number
  count: number
  /** Bumped on every change, so a reader can tell nothing changed without looking. */
  revision: number
  /** Changes to a Candle that was not the newest one; `editLog` keeps the last few starts. */
  edits: number
  editLog: Float64Array
}

export function createCandleSeries(interval: number, capacity: number): CandleSeries {
  return {
    interval,
    capacity,
    items: new Array<Building | undefined>(capacity),
    head: 0,
    count: 0,
    revision: 0,
    edits: 0,
    editLog: new Float64Array(EDITS_KEPT),
  }
}

function at(series: CandleSeries, i: number): Building {
  return series.items[(series.head + i) % series.capacity]!
}

/** The position of the first Candle starting at or after `start`. */
function lowerBound(series: CandleSeries, start: number): number {
  let lo = 0
  let hi = series.count
  // Most lookups are for the newest Candle.
  if (hi > 0 && at(series, hi - 1).start < start) return hi
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (at(series, mid).start < start) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Returns where the Candle went, or -1 when it is older than everything the ring keeps. */
function insertAt(series: CandleSeries, index: number, candle: Building): number {
  const { capacity } = series
  if (series.count === capacity) {
    if (index === 0) return -1
    series.head = (series.head + 1) % capacity
    series.count -= 1
    index -= 1
  }
  for (let i = series.count; i > index; i -= 1) {
    series.items[(series.head + i) % capacity] = at(series, i - 1)
  }
  series.items[(series.head + index) % capacity] = candle
  series.count += 1
  return index
}

function changed(series: CandleSeries, index: number, start: number): void {
  if (index < 0) return
  series.revision += 1
  if (index < series.count - 1) {
    series.editLog[series.edits % EDITS_KEPT] = start
    series.edits += 1
  }
}

function fromTrade(start: number, price: number, size: number, time: number): Building {
  return {
    start,
    open: price,
    high: price,
    low: price,
    close: price,
    volume: size,
    openTime: time,
    closeTime: time,
    backfilled: false,
  }
}

/** Adds one Trade to the Candle its exchange time falls in, however late it arrives. */
export function addTrade(series: CandleSeries, price: number, size: number, time: number): void {
  const start = Math.floor(time / series.interval) * series.interval
  const index = lowerBound(series, start)
  const found = index < series.count ? at(series, index) : undefined
  if (found?.start !== start) {
    changed(series, insertAt(series, index, fromTrade(start, price, size, time)), start)
    return
  } else if (found.backfilled) {
    // This Session's Trades win over the backfill for a minute they reach, so none counts twice.
    series.items[(series.head + index) % series.capacity] = fromTrade(start, price, size, time)
  } else {
    if (price > found.high) found.high = price
    if (price < found.low) found.low = price
    found.volume += size
    if (time < found.openTime) {
      found.open = price
      found.openTime = time
    }
    if (time >= found.closeTime) {
      found.close = price
      found.closeTime = time
    }
  }
  changed(series, index, start)
}

/** Adds Candles from the exchange where this Session's Trades have not built one. */
export function addBackfill(series: CandleSeries, candles: readonly Candle[]): void {
  for (const candle of candles) {
    const index = lowerBound(series, candle.start)
    const found = index < series.count ? at(series, index) : undefined
    if (found?.start === candle.start && !found.backfilled) continue
    const building: Building = {
      ...candle,
      openTime: candle.start,
      closeTime: candle.start + series.interval - 1,
      backfilled: true,
    }
    if (found?.start === candle.start) {
      series.items[(series.head + index) % series.capacity] = building
      changed(series, index, candle.start)
    } else {
      changed(series, insertAt(series, index, building), candle.start)
    }
  }
}

function plain(c: Building): Candle {
  return {
    start: c.start,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
  }
}

/** The Candles starting at or after `start`, oldest first. */
export function candlesFrom(series: CandleSeries, start: number): Candle[] {
  const out: Candle[] = []
  for (let i = lowerBound(series, start); i < series.count; i += 1) out.push(plain(at(series, i)))
  return out
}

/** The start of the newest Candle, or -Infinity when there is none. */
export function newestStart(series: CandleSeries): number {
  return series.count > 0 ? at(series, series.count - 1).start : -Infinity
}

/** The earliest start among the edits after the first `seen`, or -Infinity if the log lost some. */
export function earliestEditSince(series: CandleSeries, seen: number): number {
  if (series.edits - seen > EDITS_KEPT) return -Infinity
  let earliest = Infinity
  for (let i = seen; i < series.edits; i += 1) {
    earliest = Math.min(earliest, series.editLog[i % EDITS_KEPT]!)
  }
  return earliest
}

/** A copy of the newest Candle, as built so far, or null when there is none. */
export function newestCandle(series: CandleSeries): Building | null {
  return series.count > 0 ? { ...at(series, series.count - 1) } : null
}

/** Puts a copy of a Candle in, replacing one with the same start. */
export function putCandle(series: CandleSeries, candle: Building): void {
  const index = lowerBound(series, candle.start)
  const copy = { ...candle }
  if (index < series.count && at(series, index).start === candle.start) {
    series.items[(series.head + index) % series.capacity] = copy
    changed(series, index, candle.start)
  } else {
    changed(series, insertAt(series, index, copy), candle.start)
  }
}

/** Copies every Candle of `from` that starts before `before` into `to`. */
export function copyCandlesBefore(from: CandleSeries, to: CandleSeries, before: number): void {
  for (let i = 0; i < from.count; i += 1) {
    const candle = at(from, i)
    if (candle.start >= before) break
    putCandle(to, candle)
  }
}

/** Copies of the Candles that start before `before`, oldest first. */
export function candlesBefore(series: CandleSeries, before: number): Building[] {
  const out: Building[] = []
  for (let i = 0; i < series.count && at(series, i).start < before; i += 1) {
    out.push({ ...at(series, i) })
  }
  return out
}
