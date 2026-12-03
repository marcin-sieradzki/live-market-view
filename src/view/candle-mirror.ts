import type { Candle } from '../session/protocol.ts'

const KEPT = 4096
const TRIM_EVERY = 512

/**
 * The Candles of one Market and Interval the worker has sent, oldest first (ADR 0010). The newest
 * one may still be forming. `closedRevision` changes whenever a Candle other than the newest one
 * changes or a new one is appended, which is when the base canvas must be redrawn (ADR 0012).
 */
export interface CandleMirror {
  candles: Candle[]
  closedRevision: number
}

export function createCandleMirror(): CandleMirror {
  return { candles: [], closedRevision: 0 }
}

/** The index of the first Candle starting at or after `start`. */
export function firstFrom(candles: readonly Candle[], start: number): number {
  let lo = 0
  let hi = candles.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (candles[mid]!.start < start) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Merges Candles sent in a Frame update (oldest first), replacing those with the same start. */
export function mergeCandles(mirror: CandleMirror, incoming: readonly Candle[]): void {
  const { candles } = mirror
  const lengthBefore = candles.length
  let touchedClosed = false
  for (const candle of incoming) {
    const last = candles.at(-1)
    if (!last || candle.start > last.start) {
      candles.push(candle)
      continue
    }
    const at = firstFrom(candles, candle.start)
    if (candles[at]?.start === candle.start) candles[at] = candle
    else candles.splice(at, 0, candle)
    if (at < lengthBefore - 1 || candles[at] !== candles.at(-1)) touchedClosed = true
  }
  if (candles.length !== lengthBefore || touchedClosed) mirror.closedRevision += 1
  if (candles.length > KEPT + TRIM_EVERY) candles.splice(0, candles.length - KEPT)
}
