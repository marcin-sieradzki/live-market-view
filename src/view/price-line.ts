import { formatUnits } from './format.ts'
import { pointAt, type PriceSeries } from './price-series.ts'

export interface Palette {
  fg: string
  mut: string
  up: string
  down: string
  grid: string
  panel: string
  live: [string, string, string]
  number: string
}

/** Reads design D's tokens once per theme change (ADR 0015). */
export function readPalette(root: HTMLElement): Palette {
  const style = getComputedStyle(root)
  const v = (name: string) => style.getPropertyValue(name).trim()
  return {
    fg: v('--fg'),
    mut: v('--mut'),
    up: v('--up'),
    down: v('--down'),
    grid: v('--grid'),
    panel: v('--panel'),
    live: [v('--live-1'), v('--live-2'), v('--live-3')],
    number: v('--type-number'),
  }
}

const WINDOW_MS = 120_000
const MIN_SPAN_MS = 10_000
const AXIS_RIGHT = 92
const AXIS_BOTTOM = 26
const PAD = 16

const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

function niceStep(range: number, lines: number): number {
  const raw = range / lines
  const power = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * power >= raw) return m * power
  return 10 * power
}

const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300].map((s) => s * 1000)

/** Paints one Market's last price as a line over exchange time, in CSS pixels on a DPR canvas. */
export function paintPriceLine(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  series: PriceSeries,
  increment: string | null,
  palette: Palette,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const plotW = width - AXIS_RIGHT
  const plotH = height - AXIS_BOTTOM
  ctx.font = `11px ${palette.number}`
  ctx.textBaseline = 'middle'

  if (series.count === 0 || !increment || plotW < 40 || plotH < 40) {
    ctx.fillStyle = palette.mut
    ctx.textAlign = 'center'
    ctx.font = `13px ${palette.number}`
    ctx.fillText('Waiting for Trades…', width / 2, height / 2)
    return
  }

  const lastAt = pointAt(series, series.count - 1)
  const lastTime = series.times[lastAt]!
  const lastPrice = series.prices[lastAt]!
  const firstTime = series.times[pointAt(series, 0)]!
  const span = Math.max(MIN_SPAN_MS, Math.min(WINDOW_MS, lastTime - firstTime))
  const t1 = lastTime + span * 0.04
  const t0 = t1 - span

  let first = 0
  while (first < series.count - 1 && series.times[pointAt(series, first + 1)]! < t0) first += 1
  let lo = Infinity
  let hi = -Infinity
  for (let i = first; i < series.count; i += 1) {
    const p = series.prices[pointAt(series, i)]!
    if (p < lo) lo = p
    if (p > hi) hi = p
  }
  const margin = Math.max((hi - lo) * 0.15, 10)
  lo -= margin
  hi += margin

  const x = (t: number) => ((t - t0) / (t1 - t0)) * plotW
  const y = (p: number) => PAD + (1 - (p - lo) / (hi - lo)) * (plotH - 2 * PAD)

  ctx.strokeStyle = palette.grid
  ctx.lineWidth = 1
  ctx.setLineDash([1, 4])
  ctx.fillStyle = palette.mut
  ctx.textAlign = 'left'
  const step = niceStep(hi - lo, 5)
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
    const gy = Math.round(y(p)) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(plotW, gy)
    ctx.stroke()
    ctx.fillText(formatUnits(p, increment), plotW + 10, gy)
  }
  const timeStep = TIME_STEPS.find((s) => (plotW / span) * s >= 90) ?? 600_000
  ctx.textAlign = 'center'
  for (let t = Math.ceil(t0 / timeStep) * timeStep; t <= t1; t += timeStep) {
    const gx = Math.round(x(t)) + 0.5
    ctx.beginPath()
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, plotH)
    ctx.stroke()
    ctx.fillText(clock.format(t), gx, plotH + AXIS_BOTTOM / 2)
  }
  ctx.setLineDash([])

  const gradient = ctx.createLinearGradient(0, 0, plotW, 0)
  gradient.addColorStop(0, palette.live[0])
  gradient.addColorStop(0.5, palette.live[1])
  gradient.addColorStop(1, palette.live[2])
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, plotW, plotH)
  ctx.clip()
  ctx.strokeStyle = gradient
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.shadowColor = palette.live[1]
  ctx.shadowBlur = 8
  ctx.beginPath()
  for (let i = first; i < series.count; i += 1) {
    const at = pointAt(series, i)
    const px = x(series.times[at]!)
    const py = y(series.prices[at]!)
    if (i === first) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()
  ctx.shadowBlur = 0

  const ly = Math.round(y(lastPrice)) + 0.5
  ctx.strokeStyle = palette.live[2]
  ctx.globalAlpha = 0.5
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(x(lastTime), ly)
  ctx.lineTo(plotW, ly)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  ctx.fillStyle = palette.live[2]
  ctx.beginPath()
  ctx.arc(x(lastTime), y(lastPrice), 3.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const prevPrice = series.count > 1 ? series.prices[pointAt(series, series.count - 2)]! : lastPrice
  const label = formatUnits(lastPrice, increment)
  ctx.font = `600 11px ${palette.number}`
  const labelW = ctx.measureText(label).width + 12
  ctx.fillStyle = lastPrice >= prevPrice ? palette.up : palette.down
  ctx.beginPath()
  ctx.roundRect(plotW + 4, ly - 10, labelW, 20, 5)
  ctx.fill()
  ctx.fillStyle = palette.panel
  ctx.textAlign = 'left'
  ctx.fillText(label, plotW + 10, ly + 0.5)
}
