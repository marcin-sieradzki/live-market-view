/** One picker row's 1-hour line: 1-minute closes in ticks, and the minute it was last moved on. */
export interface Line {
  closes: number[]
  minute: number
  /** The ticker price the line last ended at. */
  last?: number
}

/**
 * The points to draw: the closes, then the latest ticker price (ADR 0018). Each new minute the
 * price the line last showed becomes a close and the oldest drops, so it stays an hour long.
 */
export function extendLine(line: Line, price: number, minute: number): number[] {
  if (line.closes.length === 0) return []
  if (minute > line.minute) {
    if (line.last !== undefined) line.closes = [...line.closes.slice(1), line.last]
    line.minute = minute
  }
  line.last = price
  return [...line.closes, price]
}

/** An SVG path through `points` in a `width` × `height` box, highest at the top; '' for none. */
export function sparkPath(points: readonly number[], width: number, height: number): string {
  if (points.length < 2) return ''
  const low = Math.min(...points)
  const span = Math.max(...points) - low
  return points
    .map((p, i) => {
      const x = Math.round((i * width) / (points.length - 1))
      const y = span === 0 ? height / 2 : Math.round(height - ((p - low) / span) * height)
      return `${i === 0 ? 'M' : 'L'}${x} ${y}`
    })
    .join('')
}
