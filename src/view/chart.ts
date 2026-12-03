import {
  INTERVAL_MS,
  INTERVALS,
  MARKETS,
  type Interval,
  type MarketChange,
  type MarketId,
} from '../session/protocol.ts'
import { createCandleMirror, mergeCandles, type CandleMirror } from './candle-mirror.ts'
import { fitsLayout, layoutChart, paintBase, paintTop, type ChartLayout } from './chart-painter.ts'
import type { Palette } from './palette.ts'

// The chart's two canvases (ADR 0012), attached by the React shell through ref callbacks.
let base: HTMLCanvasElement | null = null
let top: HTMLCanvasElement | null = null
let size = { width: 0, height: 0, dpr: 1 }
let resized = true

// Observing the device-pixel box makes a zoom (a DPR change) resize the canvases too.
const resize = new ResizeObserver(([entry]) => {
  if (!entry) return
  const dpr = window.devicePixelRatio || 1
  const { width, height } = entry.contentRect
  for (const canvas of [base, top]) {
    if (!canvas) continue
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }
  size = { width, height, dpr }
  resized = true
})

function observe(canvas: HTMLCanvasElement): void {
  try {
    resize.observe(canvas, { box: 'device-pixel-content-box' })
  } catch {
    // Safari has no device-pixel-content-box.
    resize.observe(canvas)
  }
}

export function attachBaseCanvas(element: HTMLCanvasElement | null): void {
  if (base) resize.unobserve(base)
  base = element
  resized = true
  if (element) observe(element)
}

export function attachTopCanvas(element: HTMLCanvasElement | null): void {
  top = element
  resized = true
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

/** What the base canvas was last drawn from; any difference means a redraw. */
interface BaseDrawn {
  mirror: CandleMirror | null
  closedRevision: number
  palette: Palette | null
  increment: string | null
}

/**
 * The candlestick chart: the Candles the worker has sent for every Market and Interval, and the
 * two canvases they are painted on. The base canvas is redrawn only when its data or view changes;
 * the top canvas every Frame (ADR 0012).
 */
export function createChart() {
  const mirrors = {} as Record<MarketId, Record<Interval, CandleMirror>>
  const clear = () => {
    for (const market of MARKETS) {
      mirrors[market] = {} as Record<Interval, CandleMirror>
      for (const interval of INTERVALS) mirrors[market][interval] = createCandleMirror()
    }
  }
  clear()
  let layout: ChartLayout | null = null
  let drawn: BaseDrawn = { mirror: null, closedRevision: -1, palette: null, increment: null }
  let visible = 0

  return {
    /** Candles drawn on the last base redraw, for the status bar. */
    visible: () => visible,

    /** Drops every Candle kept, for a Frame update that starts a new state (Replay or back to live). */
    reset: clear,

    apply(market: MarketId, change: MarketChange): void {
      if (!change.candles) return
      for (const interval of INTERVALS) {
        const candles = change.candles[interval]
        if (candles) mergeCandles(mirrors[market][interval], candles)
      }
    },

    total(market: MarketId, interval: Interval): number {
      return mirrors[market][interval].candles.length
    },

    paint(
      market: MarketId,
      interval: Interval,
      increment: string | null,
      palette: Palette,
      live: boolean,
      now: number,
    ): void {
      const baseCtx = base?.getContext('2d')
      const topCtx = top?.getContext('2d')
      if (!baseCtx || !topCtx) return
      const { width, height, dpr } = size
      const mirror = mirrors[market][interval]
      const { candles } = mirror
      const forming = candles.at(-1)

      const stale =
        resized ||
        drawn.mirror !== mirror ||
        drawn.closedRevision !== mirror.closedRevision ||
        drawn.palette !== palette ||
        drawn.increment !== increment ||
        !layout ||
        !forming ||
        !fitsLayout(layout, forming)
      if (stale) {
        resized = false
        drawn = { mirror, closedRevision: mirror.closedRevision, palette, increment }
        baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
        baseCtx.clearRect(0, 0, width, height)
        layout = increment ? layoutChart(candles, INTERVAL_MS[interval], width, height) : null
        visible = 0
        if (layout && increment) {
          visible = paintBase(baseCtx, layout, candles, increment, palette)
        } else {
          baseCtx.fillStyle = palette.mut
          baseCtx.textAlign = 'center'
          baseCtx.textBaseline = 'middle'
          baseCtx.font = `13px ${palette.number}`
          baseCtx.fillText('Waiting for Candles…', width / 2, height / 2)
        }
      }

      topCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      topCtx.clearRect(0, 0, width, height)
      if (layout && forming && increment) {
        const pulse = live && !reducedMotion.matches ? (now % 1400) / 1400 : 0
        paintTop(topCtx, layout, forming, increment, palette, live, pulse)
      }
    },
  }
}

export type Chart = ReturnType<typeof createChart>
