/**
 * Measures the frame loop: frame deltas, script time per Frame and the Feed messages each Frame
 * brought, kept in fixed rings of the last `size` Frames. Recording a Frame allocates nothing, so
 * the measuring does not disturb what it measures. The status bar paints from it; Stress mode
 * reads the same numbers.
 */
export interface FrameMetrics {
  readonly size: number
  /** Milliseconds between one Frame and the one before it. */
  readonly frameDeltas: Float64Array
  /** Milliseconds of script in each Frame. */
  readonly scriptTimes: Float64Array
  /** Feed messages that reached the view with each Frame. */
  readonly messages: Float64Array
  /** Paints that brought messages in each Frame: one, or one per message painting per message. */
  readonly paints: Float64Array
  /** Feed messages per second as it stood at each Frame. */
  readonly rates: Float64Array
  /** Where the next Frame is written. */
  head: number
  /** Frames held in the rings, at most `size`. */
  frames: number
  lastTime: number
  /** Averages over the Frames held. */
  fps: number
  frameMs: number
  scriptMs: number
  messagesPerSecond: number
  /** Messages per paint that brought any: per Frame, or per message in Stress mode's "before". */
  messagesPerPaint: number
  /** Long animation frames seen since the page opened; null where the browser cannot tell. */
  longFrames: number | null
  sums: { delta: number; script: number; messages: number; paints: number }
}

export const SPARKLINE_FRAMES = 120

export function createFrameMetrics(size = SPARKLINE_FRAMES): FrameMetrics {
  return {
    size,
    frameDeltas: new Float64Array(size),
    scriptTimes: new Float64Array(size),
    messages: new Float64Array(size),
    paints: new Float64Array(size),
    rates: new Float64Array(size),
    head: 0,
    frames: 0,
    lastTime: Number.NaN,
    fps: 0,
    frameMs: 0,
    scriptMs: 0,
    messagesPerSecond: 0,
    messagesPerPaint: 0,
    longFrames: null,
    sums: { delta: 0, script: 0, messages: 0, paints: 0 },
  }
}

/**
 * Records one Frame at `time` (the animation-frame timestamp), with the script time it took, the
 * Feed messages it brought and the paints that brought them: by default one when it brought any,
 * as the view paints once per Frame; Stress mode's paint per message passes its count. The first
 * Frame only sets the clock.
 */
export function recordFrame(
  metrics: FrameMetrics,
  time: number,
  scriptMs: number,
  messages: number,
  paints = messages > 0 ? 1 : 0,
): void {
  const last = metrics.lastTime
  metrics.lastTime = time
  if (Number.isNaN(last)) return
  const delta = time - last
  const at = metrics.head
  const sums = metrics.sums
  if (metrics.frames === metrics.size) {
    sums.delta -= metrics.frameDeltas[at]!
    sums.script -= metrics.scriptTimes[at]!
    sums.messages -= metrics.messages[at]!
    sums.paints -= metrics.paints[at]!
  } else {
    metrics.frames += 1
  }
  metrics.frameDeltas[at] = delta
  metrics.scriptTimes[at] = scriptMs
  metrics.messages[at] = messages
  metrics.paints[at] = paints
  sums.delta += delta
  sums.script += scriptMs
  sums.messages += messages
  sums.paints += paints

  const n = metrics.frames
  metrics.frameMs = sums.delta / n
  metrics.fps = sums.delta > 0 ? (1000 * n) / sums.delta : 0
  metrics.scriptMs = sums.script / n
  metrics.messagesPerSecond = sums.delta > 0 ? (1000 * sums.messages) / sums.delta : 0
  metrics.messagesPerPaint = sums.paints > 0 ? sums.messages / sums.paints : 0
  metrics.rates[at] = metrics.messagesPerSecond
  metrics.head = (at + 1) % metrics.size
}

/** The `i`th sample of one of the rings, oldest first. */
export function sampleAt(metrics: FrameMetrics, ring: Float64Array, i: number): number {
  return ring[(metrics.head + i) % metrics.size]!
}

/**
 * Counts long animation frames (the Long Animation Frames API) into `metrics.longFrames`. Where the
 * browser lacks the API it leaves `longFrames` null and returns false.
 */
export function watchLongFrames(metrics: FrameMetrics): boolean {
  if (!longFramesSupported()) return false
  metrics.longFrames = 0
  new PerformanceObserver((list) => {
    metrics.longFrames = (metrics.longFrames ?? 0) + list.getEntries().length
  }).observe({ type: 'long-animation-frame', buffered: true })
  return true
}

export function longFramesSupported(): boolean {
  return (
    typeof PerformanceObserver !== 'undefined' &&
    (PerformanceObserver.supportedEntryTypes ?? []).includes('long-animation-frame')
  )
}
