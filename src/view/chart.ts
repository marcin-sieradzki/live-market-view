import {
  INTERVAL_MS,
  INTERVALS,
  MARKETS,
  type Candle,
  type Increments,
  type Interval,
  type MarketChange,
  type MarketId,
} from '../session/protocol.ts'
import { createCandleMirror, firstFrom, mergeCandles, type CandleMirror } from './candle-mirror.ts'
import {
  candleTime,
  fitsLayout,
  layoutChart,
  paintBase,
  paintCrosshair,
  paintTop,
  plotSize,
  priceY,
  type ChartLayout,
  type Crosshair,
} from './chart-painter.ts'
import {
  candleAt,
  createChartView,
  panBy,
  pinch,
  rangeOf,
  reveal,
  showAll,
  zoomAt,
  type ChartView,
  type Extent,
  type Fingers,
} from './chart-view.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import type { Palette } from './palette.ts'
import { trading } from './trading-bridge.ts'
import { useUi } from './ui-store.ts'
import { setText } from './set-text.ts'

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

// View state (pan, zoom, crosshair): changed by the person, read by the frame loop, never React
// state. The Latest button's pressed state is the one part mirrored into the UI store.
let view: ChartView = createChartView()
let viewMirror: CandleMirror | null = null
let pointer: { x: number; y: number } | null = null
/** The Candle the keyboard's crosshair is on, by start time. */
let keyStart: number | null = null
let drag: { id: number; x: number; from: ChartView } | null = null
/** Pointers pressed on the chart (a mouse button, or up to two fingers), by id: their x now. */
const pressed = new Map<number, number>()
/** Two fingers on the chart: where they were and the view when the pinch began. */
let twoFingers: { ids: readonly [number, number]; at: Fingers; from: ChartView } | null = null
/** What the last Frame showed, for turning pointer and key input into view changes. */
let shown: { candles: readonly Candle[]; extent: Extent; plotW: number } | null = null

function setView(next: ChartView): void {
  if (next === view) return
  view = next
  if (useUi.getState().following !== next.follow) useUi.setState({ following: next.follow })
}

function zoomBy(factor: number, at: number): void {
  if (shown) setView(zoomAt(view, shown.extent, shown.plotW, factor, at))
}

/** The crosshair's place across the plot, 0 to 1, or the right edge without one. */
function crosshairAt(): number {
  if (!shown) return 1
  if (keyStart !== null) {
    const range = rangeOf(view, shown.extent, shown.plotW)
    const at =
      (keyStart - range.start + shown.extent.interval / 2) / (range.slots * shown.extent.interval)
    return Math.min(1, Math.max(0, at))
  }
  return 1
}

export const zoomIn = () => zoomBy(1 / 1.4, crosshairAt())
export const zoomOut = () => zoomBy(1.4, crosshairAt())

export function showAllCandles(): void {
  if (shown) setView(showAll(shown.extent))
}

export function showLatest(): void {
  keyStart = null
  setView(createChartView())
}

function moveKeyCrosshair(by: number): void {
  if (!shown) return
  const { candles, extent, plotW } = shown
  const from = keyStart === null ? candles.length - 1 : firstFrom(candles, keyStart)
  const index = Math.min(candles.length - 1, Math.max(0, from + by))
  keyStart = candles[index]!.start
  setView(reveal(view, extent, plotW, keyStart))
}

const point = (canvas: HTMLCanvasElement, e: PointerEvent | WheelEvent) => {
  const r = canvas.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}

/** Shows the exit drag a pointer event first; it lives in the trading chunk (ADR 0019). */
const exits = (
  type: 'down' | 'move' | 'up' | 'cancel',
  e: PointerEvent,
  at: { x: number; y: number },
) => trading.view?.exitPointer(type, e.pointerId, e.pointerType, at.x, at.y) ?? null

function listen(canvas: HTMLCanvasElement, signal: AbortSignal): void {
  const options = { signal }
  // One pointer pans; two fingers pinch. Each change in the pointers pressed starts the gesture
  // again from the view as it is, so lifting a finger mid-pinch carries on as a pan.
  const restart = () => {
    const ids = [...pressed.keys()]
    drag = null
    twoFingers = null
    if (ids.length === 1) drag = { id: ids[0]!, x: pressed.get(ids[0]!)!, from: view }
    if (ids.length === 2) {
      const pair = [ids[0]!, ids[1]!] as const
      twoFingers = { ids: pair, at: [pressed.get(pair[0])!, pressed.get(pair[1])!], from: view }
      pointer = null
    }
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || pressed.size >= 2 || (pressed.size === 1 && e.pointerType === 'mouse'))
        return
      canvas.setPointerCapture(e.pointerId)
      const at = point(canvas, e)
      // A press on a Take-profit or Stop-loss line is the exit drag's, not a pan (ADR 0019).
      if (exits('down', e, at) === 'claimed') return
      pressed.set(e.pointerId, at.x)
      restart()
    },
    options,
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const at = point(canvas, e)
      keyStart = null
      const exit = exits('move', e, at)
      if (pressed.size === 0) canvas.style.cursor = exit ? 'row-resize' : ''
      if (exit === 'claimed') {
        // A finger's long press grabbed the line it was panning from: the pan stops there.
        if (pressed.delete(e.pointerId)) restart()
        pointer = null
        return
      }
      if (pressed.has(e.pointerId)) pressed.set(e.pointerId, at.x)
      if (twoFingers) {
        const [a, b] = twoFingers.ids
        if (shown) {
          const to: Fingers = [pressed.get(a)!, pressed.get(b)!]
          setView(pinch(twoFingers.from, shown.extent, shown.plotW, twoFingers.at, to))
        }
        return
      }
      pointer = at
      if (drag?.id === e.pointerId && shown) {
        setView(panBy(drag.from, shown.extent, shown.plotW, at.x - drag.x))
      }
    },
    options,
  )
  const end = (e: PointerEvent) => {
    exits(e.type === 'pointerup' ? 'up' : 'cancel', e, point(canvas, e))
    if (!pressed.delete(e.pointerId)) return
    restart()
    // A finger lifted off the glass leaves no crosshair behind.
    if (e.pointerType !== 'mouse' && pressed.size === 0) pointer = null
  }
  canvas.addEventListener('pointerup', end, options)
  canvas.addEventListener('pointercancel', end, options)
  canvas.addEventListener(
    'pointerleave',
    (e) => {
      if (e.pointerType === 'mouse' || !drag) pointer = null
    },
    options,
  )
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!shown) return
      e.preventDefault()
      const at = Math.min(1, Math.max(0, point(canvas, e).x / shown.plotW))
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY
      zoomBy(Math.exp(delta * 0.0015), at)
    },
    { signal, passive: false },
  )
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowRight':
          moveKeyCrosshair((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1))
          pointer = null
          break
        case '+':
        case '=':
          zoomIn()
          break
        case '-':
        case '_':
          zoomOut()
          break
        case 'End':
          showLatest()
          break
        case 'Escape':
          keyStart = null
          pointer = null
          break
        default:
          return
      }
      e.preventDefault()
    },
    options,
  )
}

let listening: AbortController | null = null

export function attachBaseCanvas(element: HTMLCanvasElement | null): void {
  if (base) resize.unobserve(base)
  listening?.abort()
  listening = null
  pressed.clear()
  drag = null
  twoFingers = null
  base = element
  resized = true
  if (element) {
    observe(element)
    listening = new AbortController()
    listen(element, listening.signal)
  }
}

export function attachTopCanvas(element: HTMLCanvasElement | null): void {
  top = element
  resized = true
}

// The legend in the chart's top-left, written with textContent only when its Candle changes.
type LegendField = 'time' | 'open' | 'high' | 'low' | 'close' | 'volume'
const legend: Record<LegendField, HTMLElement | null> = {
  time: null,
  open: null,
  high: null,
  low: null,
  close: null,
  volume: null,
}
let legendRoot: HTMLElement | null = null
let legendShown: { candle: Candle | null; increments: Increments | null } = {
  candle: null,
  increments: null,
}

export function attachLegend(element: HTMLElement | null): void {
  legendRoot = element
  legendShown = { candle: null, increments: null }
}

const legendRef = (field: LegendField) => (element: HTMLElement | null) => {
  legend[field] = element
  legendShown = { candle: null, increments: null }
}

/** Ref callbacks for the legend's values, stable for React. */
export const attachLegendField: Record<LegendField, (element: HTMLElement | null) => void> = {
  time: legendRef('time'),
  open: legendRef('open'),
  high: legendRef('high'),
  low: legendRef('low'),
  close: legendRef('close'),
  volume: legendRef('volume'),
}

function writeLegend(candle: Candle | null, increments: Increments | null, interval: number): void {
  if (candle === legendShown.candle && increments === legendShown.increments) return
  legendShown = { candle, increments }
  const text = (field: LegendField, value: string) => {
    const element = legend[field]
    if (element) setText(element, value)
  }
  if (!candle || !increments) {
    for (const field of Object.keys(legend) as LegendField[]) text(field, '—')
    return
  }
  const price = (units: number) => formatUnits(units, increments.price)
  text('time', candleTime(candle.start, interval))
  text('open', price(candle.open))
  text('high', price(candle.high))
  text('low', price(candle.low))
  text('close', price(candle.close))
  text('volume', formatUnitsTo(candle.volume, increments.size, 4))
  if (legendRoot) legendRoot.dataset.dir = candle.close >= candle.open ? 'up' : 'down'
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

/** What the base canvas was last drawn from; any difference means a redraw. */
interface BaseDrawn {
  mirror: CandleMirror | null
  closedRevision: number
  palette: Palette | null
  increment: string | null
  start: number
  slots: number
}

/**
 * The candlestick chart: the Candles the worker has sent for every Market and Interval, and the
 * two canvases they are painted on. The base canvas is redrawn only when its data or view changes;
 * the top canvas, with the crosshair, every Frame (ADR 0012).
 */
export function createChart() {
  const mirrors = {} as Record<MarketId, Record<Interval, CandleMirror>>
  const clear = (only?: MarketId) => {
    for (const market of only ? [only] : MARKETS) {
      mirrors[market] = {} as Record<Interval, CandleMirror>
      for (const interval of INTERVALS) mirrors[market][interval] = createCandleMirror()
    }
  }
  clear()
  let layout: ChartLayout | null = null
  let drawn: BaseDrawn = {
    mirror: null,
    closedRevision: -1,
    palette: null,
    increment: null,
    start: 0,
    slots: 0,
  }
  let visible = 0
  /** Markets whose Candles a restarted worker sends again from the start. */
  const resetPending = new Set<MarketId>()

  return {
    /** Candles drawn on the last base redraw, for the status bar. */
    visible: () => visible,

    /**
     * Drops every Candle at once, for a Frame update that starts a new state (Replay, Back to
     * live), or one Market's, when it joins the state again.
     */
    clear(only?: MarketId): void {
      if (only) resetPending.delete(only)
      else resetPending.clear()
      clear(only)
    },

    apply(market: MarketId, change: MarketChange): void {
      if (!change.candles) return
      // The old Candles stay on screen until the new worker's first ones replace them all.
      if (resetPending.delete(market)) {
        for (const interval of INTERVALS) mirrors[market][interval] = createCandleMirror()
      }
      for (const interval of INTERVALS) {
        const candles = change.candles[interval]
        if (candles) mergeCandles(mirrors[market][interval], candles)
      }
    },

    /** A restarted worker sends every Candle again, backfill included (ADR 0007). */
    reset(): void {
      for (const market of MARKETS) resetPending.add(market)
    },

    total(market: MarketId, interval: Interval): number {
      return mirrors[market][interval].candles.length
    },

    paint(
      market: MarketId,
      interval: Interval,
      increments: Increments | null,
      palette: Palette,
      live: boolean,
      now: number,
      /** Stress mode's "before" of ADR 0012: the base canvas is redrawn every Frame too. */
      whole = false,
    ): void {
      const baseCtx = base?.getContext('2d')
      const topCtx = top?.getContext('2d')
      if (!baseCtx || !topCtx) return
      const { width, height, dpr } = size
      const increment = increments?.price ?? null
      const mirror = mirrors[market][interval]
      const { candles } = mirror
      const forming = candles.at(-1)
      const ms = INTERVAL_MS[interval]

      if (mirror !== viewMirror) {
        viewMirror = mirror
        keyStart = null
        setView(createChartView())
      }
      const plot = plotSize(width, height)
      shown =
        forming && plot
          ? {
              candles,
              extent: { oldest: candles[0]!.start, newest: forming.start, interval: ms },
              plotW: plot.plotW,
            }
          : null
      const range = shown ? rangeOf(view, shown.extent, shown.plotW) : null

      const stale =
        whole ||
        resized ||
        drawn.mirror !== mirror ||
        drawn.closedRevision !== mirror.closedRevision ||
        drawn.palette !== palette ||
        drawn.increment !== increment ||
        drawn.start !== range?.start ||
        drawn.slots !== range?.slots ||
        !layout ||
        !forming ||
        !fitsLayout(layout, forming, candles.length - 1)
      if (stale) {
        resized = false
        drawn = {
          mirror,
          closedRevision: mirror.closedRevision,
          palette,
          increment,
          start: range?.start ?? 0,
          slots: range?.slots ?? 0,
        }
        baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
        baseCtx.clearRect(0, 0, width, height)
        layout = increment && range ? layoutChart(candles, ms, width, height, range) : null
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
      let cross: Crosshair | null = null
      if (layout && forming && increment) {
        // One pulse every 1.4 s, well under three flashes a second.
        const pulse = reducedMotion.matches ? null : (now % 1400) / 1400
        // Under the live price, so its pill stays readable where they meet.
        trading.view?.lines(topCtx, layout, market, increment, palette)
        paintTop(topCtx, layout, forming, increment, palette, live, pulse)
        if (keyStart !== null) {
          const candle = candles[firstFrom(candles, keyStart)]
          if (candle?.start === keyStart)
            cross = { start: keyStart, y: priceY(layout, candle.close) }
          else keyStart = null
        } else if (pointer && range && pointer.x < layout.plotW && pointer.y < layout.plotH) {
          cross = { start: candleAt(range, ms, layout.plotW, pointer.x), y: pointer.y }
        }
        if (cross) paintCrosshair(topCtx, layout, cross, increment, palette)
      }
      let legendCandle = forming ?? null
      if (cross) {
        const under = candles[firstFrom(candles, cross.start)]
        if (under?.start === cross.start) legendCandle = under
      }
      writeLegend(legendCandle, increments, ms)
    },
  }
}

export type Chart = ReturnType<typeof createChart>
