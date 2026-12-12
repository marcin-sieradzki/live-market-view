import { sampleAt, type FrameMetrics } from './metrics.ts'
import { setText } from './set-text.ts'

/** Numbers change four times a second so they can be read; the sparklines move every Frame. */
const TEXT_EVERY_MS = 250
const SPARK_WIDTH = 72
const SPARK_HEIGHT = 16
const BUDGET_MS = 1000 / 60

export type StatusText =
  'fps' | 'frame' | 'script' | 'rate' | 'perPaint' | 'candles' | 'longFrames' | 'recording'
export type Sparkline = 'fps' | 'frame' | 'rate'

interface StatusPalette {
  line: string
  budget: string
}

const texts: Record<StatusText, HTMLElement | null> = {
  fps: null,
  frame: null,
  script: null,
  rate: null,
  perPaint: null,
  candles: null,
  longFrames: null,
  recording: null,
}
const shown: Record<StatusText, string> = {
  fps: '',
  frame: '',
  script: '',
  rate: '',
  perPaint: '',
  candles: '',
  longFrames: '',
  recording: '',
}
const sparks: Record<
  Sparkline,
  { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; dpr: number } | null
> = { fps: null, frame: null, rate: null }

function textRef(name: StatusText) {
  return (element: HTMLElement | null) => {
    texts[name] = element
    shown[name] = ''
  }
}

function sparkRef(name: Sparkline) {
  return (canvas: HTMLCanvasElement | null) => {
    const ctx = canvas?.getContext('2d') ?? null
    sparks[name] = canvas && ctx ? { canvas, ctx, dpr: 0 } : null
  }
}

// Ref callbacks for the status bar's live text and sparklines, stable for React.
export const attachFpsText = textRef('fps')
export const attachFrameText = textRef('frame')
export const attachScriptText = textRef('script')
export const attachRateText = textRef('rate')
export const attachPerPaintText = textRef('perPaint')
export const attachCandlesText = textRef('candles')
export const attachLongFramesText = textRef('longFrames')
export const attachRecordingText = textRef('recording')
export const attachFpsSparkline = sparkRef('fps')
export const attachFrameSparkline = sparkRef('frame')
export const attachRateSparkline = sparkRef('rate')

let candlesDrawn = -1
let candlesTotal = -1

/** The chart reports how many Candles it drew out of the total it holds. */
export function showCandlesDrawn(drawn: number, total: number): void {
  candlesDrawn = drawn
  candlesTotal = total
}

let modeElement: HTMLElement | null = null
let modeLabel: HTMLElement | null = null
let shownMode = ''

/** The mode's wrapper: its `data-mode` colours the dot, and its label names the mode. */
export function attachModeText(element: HTMLElement | null): void {
  modeElement = element
  modeLabel = element?.querySelector<HTMLElement>('[data-mode-label]') ?? null
  shownMode = ''
}

type Mode = 'live' | 'replay' | 'paused'

/** The mode's label: a Stress mode run plays a Recording, so it is never called LIVE. */
export function modeText(mode: Mode, speed: number, stressLoad: number | null): string {
  if (mode === 'paused') return 'PAUSED'
  if (mode === 'replay') return `REPLAY ${speed}x`
  return stressLoad === null ? 'LIVE' : `STRESS x${stressLoad}`
}

let shownModeOf: { mode: Mode; speed: number } = { mode: 'live', speed: 1 }
let stressLoad: number | null = null

/** LIVE, REPLAY with its speed, PAUSED or STRESS; written at once, since a person just asked. */
export function showMode(mode: Mode, speed: number): void {
  shownModeOf = { mode, speed }
  const text = modeText(mode, speed, stressLoad)
  if (!modeElement || !modeLabel || text === shownMode) return
  modeElement.dataset.mode = mode === 'live' && stressLoad !== null ? 'replay' : mode
  setText(modeLabel, text)
  shownMode = text
}

/** Stress mode's load, or null outside it; the mode label names it. */
export function showStressLoad(load: number | null): void {
  stressLoad = load
  showMode(shownModeOf.mode, shownModeOf.speed)
}

let recordingMs = -1

/** The Recording's length, once the Session reports it. */
export function showRecordingLength(ms: number): void {
  recordingMs = ms
}

export function readStatusPalette(root: HTMLElement): StatusPalette {
  const style = getComputedStyle(root)
  return {
    line: style.getPropertyValue('--acc').trim(),
    budget: style.getPropertyValue('--mut').trim(),
  }
}

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const tenth = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function write(name: StatusText, text: string): void {
  const element = texts[name]
  if (!element || shown[name] === text) return
  setText(element, text)
  shown[name] = text
}

function clockOf(ms: number): string {
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

let textAt = -Infinity

/** Paints the status bar from the frame metrics; called once per Frame by the loop. */
export function paintStatusBar(metrics: FrameMetrics, now: number, palette: StatusPalette): void {
  paintSparkline('fps', metrics, metrics.frameDeltas, toFps, 70, palette, 0)
  paintSparkline('frame', metrics, metrics.frameDeltas, same, 40, palette, BUDGET_MS)
  paintSparkline('rate', metrics, metrics.rates, same, 1, palette, 0)
  if (now - textAt < TEXT_EVERY_MS) return
  textAt = now
  write('fps', whole.format(metrics.fps))
  write('frame', `${tenth.format(metrics.frameMs)} ms`)
  write('script', `${tenth.format(metrics.scriptMs)} ms`)
  write('rate', `${whole.format(metrics.messagesPerSecond)} msg/s`)
  write('perPaint', tenth.format(metrics.messagesPerPaint))
  write(
    'candles',
    candlesTotal < 0 ? '—' : `${whole.format(candlesDrawn)} of ${whole.format(candlesTotal)}`,
  )
  write('longFrames', metrics.longFrames === null ? '' : whole.format(metrics.longFrames))
  write('recording', recordingMs < 0 ? '—' : clockOf(recordingMs))
}

function toFps(delta: number): number {
  return delta > 0 ? 1000 / delta : 0
}

function same(value: number): number {
  return value
}

/** A 120-Frame line, scaled to at least `floor`, with an optional budget line. Allocates nothing. */
function paintSparkline(
  name: Sparkline,
  metrics: FrameMetrics,
  ring: Float64Array,
  value: (sample: number) => number,
  floor: number,
  palette: StatusPalette,
  budget: number,
): void {
  const spark = sparks[name]
  if (!spark) return
  const { canvas, ctx } = spark
  const dpr = window.devicePixelRatio || 1
  if (spark.dpr !== dpr) {
    canvas.width = Math.round(SPARK_WIDTH * dpr)
    canvas.height = Math.round(SPARK_HEIGHT * dpr)
    spark.dpr = dpr
  }
  const size = metrics.size
  let max = floor
  for (let i = 0; i < size; i += 1) {
    const v = value(ring[i]!)
    if (v * 1.15 > max) max = v * 1.15
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, SPARK_WIDTH, SPARK_HEIGHT)
  const h = SPARK_HEIGHT
  if (budget > 0) {
    ctx.fillStyle = palette.budget
    ctx.globalAlpha = 0.6
    ctx.fillRect(0, Math.round(h - 1 - (budget / max) * (h - 2)), SPARK_WIDTH, 1)
    ctx.globalAlpha = 1
  }
  const empty = size - metrics.frames
  ctx.beginPath()
  for (let i = empty; i < size; i += 1) {
    const v = value(sampleAt(metrics, ring, i))
    const x = (i / (size - 1)) * SPARK_WIDTH
    const y = h - 1 - Math.min(1, v / max) * (h - 2)
    if (i === empty) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.strokeStyle = palette.line
  ctx.lineWidth = 1.25
  ctx.lineJoin = 'round'
  ctx.stroke()
}
