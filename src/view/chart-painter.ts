import type { Candle } from '../session/protocol.ts'
import { firstFrom } from './candle-mirror.ts'
import type { Range } from './chart-view.ts'
import { formatUnits } from './format.ts'
import type { Palette } from './palette.ts'

const AXIS_RIGHT = 84
const AXIS_BOTTOM = 22

/** The plot's width and height for a canvas size, or null when too small to draw in. */
export function plotSize(width: number, height: number): { plotW: number; plotH: number } | null {
  const plotW = width - AXIS_RIGHT
  const plotH = height - AXIS_BOTTOM
  return plotW < 60 || plotH < 80 ? null : { plotW, plotH }
}

/** Where everything sits, worked out once per base redraw and shared with the top canvas. */
export interface ChartLayout {
  width: number
  height: number
  plotW: number
  /** Bottom of the Candles' area, top of the volume strip, bottom of the plot (above the time axis). */
  priceH: number
  volTop: number
  plotH: number
  interval: number
  slot: number
  t0: number
  /** Indexes of the first visible Candle in the mirror and one past the last; the newest Candle is the forming one. */
  first: number
  end: number
  lo: number
  hi: number
  vmax: number
}

/** The Candles in `range` and the scales they need (ADR 0012: only visible Candles are drawn). */
export function layoutChart(
  candles: readonly Candle[],
  interval: number,
  width: number,
  height: number,
  range: Range,
): ChartLayout | null {
  const plot = plotSize(width, height)
  const newest = candles.at(-1)
  if (!newest || !plot) return null
  const { plotW, plotH } = plot
  const slot = plotW / range.slots
  const t0 = range.start
  const first = firstFrom(candles, t0 - interval)
  const end = firstFrom(candles, t0 + range.slots * interval)
  let lo = Infinity
  let hi = -Infinity
  let vmax = 0
  for (let i = first; i < end; i += 1) {
    const c = candles[i]!
    if (c.low < lo) lo = c.low
    if (c.high > hi) hi = c.high
    if (c.volume > vmax) vmax = c.volume
  }
  if (lo > hi) {
    lo = newest.low
    hi = newest.high
  }
  const pad = Math.max((hi - lo) * 0.08, 5)
  const volH = Math.round(plotH * 0.17)
  return {
    width,
    height,
    plotW,
    priceH: plotH - volH - 10,
    volTop: plotH - volH,
    plotH,
    interval,
    slot,
    t0,
    first,
    end,
    lo: lo - pad,
    hi: hi + pad * 1.6,
    vmax: vmax || 1,
  }
}

/** True when the forming Candle is off the plot or still fits the scales the base canvas was drawn with. */
export function fitsLayout(layout: ChartLayout, candle: Candle, formingIndex: number): boolean {
  if (formingIndex >= layout.end) return true
  return candle.low >= layout.lo && candle.high <= layout.hi && candle.volume <= layout.vmax
}

const x = (l: ChartLayout, start: number) => ((start - l.t0) / l.interval + 0.5) * l.slot
const y = (l: ChartLayout, price: number) => ((l.hi - price) / (l.hi - l.lo)) * l.priceH
const bodyWidth = (l: ChartLayout) => Math.max(1, Math.floor(l.slot * 0.7))

function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * power >= raw) return m * power
  return 10 * power
}

const SECOND = 1000
const TIME_STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400,
].map((s) => s * SECOND)
const clockSeconds = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})
const clockMinutes = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

/** A Candle's start as the crosshair and the legend show it: day and clock, with seconds below 1m. */
export function candleTime(start: number, interval: number): string {
  const clock = interval < 60 * SECOND ? clockSeconds : clockMinutes
  return `${day.format(start)} ${clock.format(start)}`
}

function timeLabel(time: number, step: number): string {
  if (step < 60 * SECOND) return clockSeconds.format(time)
  const local = new Date(time)
  if (local.getHours() === 0 && local.getMinutes() === 0) return day.format(time)
  return clockMinutes.format(time)
}

/** One Candle's wick and body added to the current path. */
function addCandle(ctx: CanvasRenderingContext2D, l: ChartLayout, c: Candle, bw: number): void {
  const cx = Math.round(x(l, c.start))
  const yh = y(l, c.high)
  ctx.rect(cx, yh, 1, Math.max(1, y(l, c.low) - yh))
  if (l.slot < 3) return
  const top = y(l, Math.max(c.open, c.close))
  const h = Math.max(1, y(l, Math.min(c.open, c.close)) - top)
  if (bw >= 5 && h >= 4) ctx.roundRect(cx - (bw >> 1), top, bw, h, 1.5)
  else ctx.rect(cx - (bw >> 1), top, bw, h)
}

/** One Candle's volume as a column of dots (or a bar when too narrow) added to the current path. */
function addVolume(ctx: CanvasRenderingContext2D, l: ChartLayout, c: Candle, bw: number): void {
  const vh = Math.max(1, (c.volume / l.vmax) * (l.plotH - l.volTop - 4))
  const left = Math.round(x(l, c.start)) - (bw >> 1)
  if (bw < 4) {
    ctx.rect(left, l.plotH - vh, bw, vh)
    return
  }
  const d = Math.min(bw, 5)
  const dots = Math.max(1, Math.round(vh / (d + 2)))
  const dx = left + ((bw - d) >> 1)
  for (let j = 0; j < dots; j += 1) {
    const dy = l.plotH - 3 - j * (d + 2) - d
    ctx.moveTo(dx + d, dy + d / 2)
    ctx.arc(dx + d / 2, dy + d / 2, d / 2, 0, Math.PI * 2)
  }
}

/**
 * The base canvas (ADR 0012): grid, axes, and every visible Candle but the forming one with its
 * volume, in two fills per colour however many Candles there are. Returns the Candles drawn.
 */
export function paintBase(
  ctx: CanvasRenderingContext2D,
  l: ChartLayout,
  candles: readonly Candle[],
  increment: string,
  palette: Palette,
): number {
  ctx.font = `11px ${palette.number}`
  ctx.textBaseline = 'middle'

  // Grid and axes.
  const priceStep = niceStep((l.hi - l.lo) / Math.max(2, Math.floor(l.priceH / 64)))
  const timeStep =
    TIME_STEPS.find((s) => s >= l.interval && (s / l.interval) * l.slot >= 90) ?? 7 * 86400 * SECOND
  const tEnd = l.t0 + (l.plotW / l.slot) * l.interval
  const offset = new Date(l.t0).getTimezoneOffset() * 60 * SECOND
  const firstTick = Math.ceil((l.t0 - offset) / timeStep) * timeStep + offset
  ctx.strokeStyle = palette.grid
  ctx.lineWidth = 1
  ctx.setLineDash([1, 5])
  ctx.beginPath()
  for (let p = Math.ceil(l.lo / priceStep) * priceStep; p < l.hi; p += priceStep) {
    const gy = Math.round(y(l, p)) + 0.5
    if (gy > l.priceH) break
    ctx.moveTo(0, gy)
    ctx.lineTo(l.plotW, gy)
  }
  for (let t = firstTick; t < tEnd; t += timeStep) {
    const gx = Math.round(x(l, t) - l.slot / 2) + 0.5
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, l.plotH)
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = palette.grid
  ctx.fillRect(l.plotW, 0, 1, l.plotH)
  ctx.fillRect(0, l.plotH, l.width, 1)
  ctx.fillRect(0, l.volTop - 5, l.plotW, 1)

  ctx.fillStyle = palette.mut
  ctx.textAlign = 'left'
  for (let p = Math.ceil(l.lo / priceStep) * priceStep; p < l.hi; p += priceStep) {
    const gy = y(l, p)
    if (gy > 8 && gy < l.priceH - 4) ctx.fillText(formatUnits(p, increment), l.plotW + 10, gy)
  }
  ctx.textAlign = 'center'
  for (let t = firstTick; t < tEnd; t += timeStep) {
    const gx = x(l, t) - l.slot / 2
    if (gx > 30 && gx < l.plotW - 30) ctx.fillText(timeLabel(t, timeStep), gx, l.plotH + 11)
  }

  // Closed Candles and their volume: one fill for bodies and wicks, one for dots, per colour.
  const bw = bodyWidth(l)
  const closedEnd = Math.min(l.end, candles.length - 1)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, l.plotW, l.plotH)
  ctx.clip()
  for (const up of [true, false]) {
    ctx.beginPath()
    for (let i = l.first; i < closedEnd; i += 1) {
      const c = candles[i]!
      if (c.close >= c.open === up) addCandle(ctx, l, c, bw)
    }
    ctx.fillStyle = up ? palette.up : palette.down
    ctx.fill()
    ctx.beginPath()
    for (let i = l.first; i < closedEnd; i += 1) {
      const c = candles[i]!
      if (c.close >= c.open === up) addVolume(ctx, l, c, bw)
    }
    ctx.globalAlpha = 0.85
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.restore()
  return l.end - l.first
}

/**
 * The top canvas, every Frame (ADR 0012): the forming Candle, glowing while live, and the live
 * price line with its glow, pulsing dot and price label. `pulse` runs 0 to 1; null under reduced
 * motion, which turns the glows and the pulse off (design D).
 */
export function paintTop(
  ctx: CanvasRenderingContext2D,
  l: ChartLayout,
  forming: Candle,
  increment: string,
  palette: Palette,
  live: boolean,
  pulse: number | null,
): void {
  const glow = live && pulse !== null
  const up = forming.close >= forming.open
  const colour = up ? palette.up : palette.down
  const bw = bodyWidth(l)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, l.plotW, l.plotH)
  ctx.clip()
  ctx.fillStyle = colour
  if (glow) {
    ctx.shadowColor = colour
    ctx.shadowBlur = 14
  }
  ctx.beginPath()
  addCandle(ctx, l, forming, bw)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.beginPath()
  addVolume(ctx, l, forming, bw)
  ctx.globalAlpha = 0.85
  ctx.fill()
  ctx.globalAlpha = 1

  const ly = Math.round(y(l, forming.close)) + 0.5
  if (live) {
    const gradient = ctx.createLinearGradient(0, 0, l.plotW, 0)
    gradient.addColorStop(0, 'rgba(90, 160, 255, 0)')
    gradient.addColorStop(0.4, palette.live[0])
    gradient.addColorStop(0.8, palette.live[1])
    gradient.addColorStop(1, palette.live[2])
    ctx.strokeStyle = gradient
    ctx.lineWidth = 1.5
    if (glow) {
      ctx.shadowColor = palette.live[1]
      ctx.shadowBlur = 8
    }
  } else {
    ctx.strokeStyle = palette.mut
    ctx.lineWidth = 1
    ctx.setLineDash([2, 3])
  }
  ctx.beginPath()
  ctx.moveTo(0, ly)
  ctx.lineTo(l.plotW, ly)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.shadowBlur = 0
  if (live) {
    const dx = Math.min(l.plotW - 8, Math.round(x(l, forming.start)) + Math.max(6, l.slot * 0.6))
    if (pulse !== null && pulse > 0) {
      ctx.globalAlpha = (1 - pulse) * 0.45
      ctx.fillStyle = palette.live[2]
      ctx.beginPath()
      ctx.arc(dx, ly, 4 + pulse * 10, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = palette.live[2]
    ctx.beginPath()
    ctx.arc(dx, ly, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = palette.panel
    ctx.beginPath()
    ctx.arc(dx, ly, 1.5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  axisLabel(ctx, l, formatUnits(forming.close, increment), ly, colour, palette.panel, palette)
}

/** A label in a rounded pill on the price axis, kept inside the price area. */
function axisLabel(
  ctx: CanvasRenderingContext2D,
  l: ChartLayout,
  label: string,
  at: number,
  fill: string,
  ink: string,
  palette: Palette,
): void {
  const ly = Math.min(Math.max(at, 10), l.priceH - 10)
  ctx.font = `600 11px ${palette.number}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(l.plotW + 4, ly - 10, l.width - l.plotW - 8, 20, 6)
  ctx.fill()
  ctx.fillStyle = ink
  ctx.fillText(label, l.plotW + 10, ly + 0.5)
}

/** Where the crosshair is: the Candle slot it marks, and its height in CSS pixels. */
export interface Crosshair {
  start: number
  y: number
}

/** The y of a price, for placing the keyboard's crosshair on a Candle's close. */
export function priceY(l: ChartLayout, price: number): number {
  return y(l, price)
}

/**
 * The crosshair on the top canvas: dashed lines through the Candle slot and the pointer's height,
 * with the price there and the slot's time in pills on the axes.
 */
export function paintCrosshair(
  ctx: CanvasRenderingContext2D,
  l: ChartLayout,
  cross: Crosshair,
  increment: string,
  palette: Palette,
): void {
  const cx = Math.round(x(l, cross.start)) + 0.5
  const cy = Math.round(cross.y) + 0.5
  const onPrice = cross.y >= 0 && cross.y <= l.priceH
  ctx.save()
  ctx.strokeStyle = palette.mut
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(cx, 0)
  ctx.lineTo(cx, l.plotH)
  if (onPrice) {
    ctx.moveTo(0, cy)
    ctx.lineTo(l.plotW, cy)
  }
  ctx.stroke()
  ctx.restore()
  if (onPrice) {
    const price = Math.round(l.hi - (cross.y / l.priceH) * (l.hi - l.lo))
    axisLabel(ctx, l, formatUnits(price, increment), cross.y, palette.fg, palette.panel, palette)
  }
  const label = candleTime(cross.start, l.interval)
  // Its text settings stay with it, so what paints after it next Frame starts from its own.
  ctx.save()
  ctx.font = `600 11px ${palette.number}`
  const w = ctx.measureText(label).width + 16
  const tx = Math.max(w / 2, Math.min(l.plotW - w / 2, cx))
  ctx.fillStyle = palette.fg
  ctx.beginPath()
  ctx.roundRect(tx - w / 2, l.plotH + 2, w, l.height - l.plotH - 4, 6)
  ctx.fill()
  ctx.fillStyle = palette.panel
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, tx, (l.plotH + l.height) / 2 + 0.5)
  ctx.restore()
}
