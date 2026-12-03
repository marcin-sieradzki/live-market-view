import {
  MARKETS,
  type ConnectionState,
  type FeedChoice,
  type FrameUpdate,
  type FromWorker,
  type Increments,
  type MarketId,
  type ToWorker,
} from '../session/protocol.ts'
import { applyBookChange, paintBook } from './book-table.ts'
import { formatUnits } from './format.ts'
import { createFrameMetrics, recordFrame, watchLongFrames } from './metrics.ts'
import { paintPriceLine, readPalette, type Palette } from './price-line.ts'
import { createPriceSeries, pushPoint, type PriceSeries } from './price-series.ts'
import { paintStatusBar, readStatusPalette } from './status-bar.ts'
import { useUi } from './ui-store.ts'

interface Painted {
  series: PriceSeries
  increments: Increments | null
  lastPrice: number | null
}

// The DOM the loop writes into, attached by the React shell through ref callbacks.
let canvas: HTMLCanvasElement | null = null
let ctx: CanvasRenderingContext2D | null = null
let size = { width: 0, height: 0, dpr: 1 }
let domChanged = true
let connectionLabel: HTMLElement | null = null
let priceLabel: HTMLElement | null = null
let shownConnection = ''
let shownPrice = ''

// Observing the device-pixel box makes a zoom (a DPR change) resize the canvas too.
const resize = new ResizeObserver(([entry]) => {
  if (!entry || !canvas) return
  const dpr = window.devicePixelRatio || 1
  const { width, height } = entry.contentRect
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  size = { width, height, dpr }
  domChanged = true
})

export function attachCanvas(element: HTMLCanvasElement | null): void {
  if (canvas) resize.unobserve(canvas)
  canvas = element
  ctx = element?.getContext('2d') ?? null
  domChanged = true
  if (!element) return
  try {
    resize.observe(element, { box: 'device-pixel-content-box' })
  } catch {
    // Safari has no device-pixel-content-box.
    resize.observe(element)
  }
}

export function attachConnectionLabel(element: HTMLElement | null): void {
  connectionLabel = element
  shownConnection = ''
  domChanged = true
}

export function attachPriceLabel(element: HTMLElement | null): void {
  priceLabel = element
  shownPrice = ''
  domChanged = true
}

/**
 * The one animation-frame loop (ADR 0002): it paints from what the worker sent, writes live text
 * straight into the DOM, and asks the worker for the next Frame update after each Frame (ADR 0010).
 * It never touches React state or class names (ADR 0015).
 */
export function startFrameLoop(feed: FeedChoice) {
  const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
  const markets = {} as Record<MarketId, Painted>
  for (const market of MARKETS) {
    markets[market] = { series: createPriceSeries(), increments: null, lastPrice: null }
  }
  let connection: ConnectionState = 'offline'
  let pulling = false
  let dirty = true

  let palette: Palette | null = null
  let statusPalette = readStatusPalette(document.documentElement)
  const metrics = createFrameMetrics()
  watchLongFrames(metrics)
  // Feed messages and script time since the last Frame was recorded.
  let messages = 0
  let applyMs = 0
  let scriptMs = 0
  let paintedTheme: string | null = null
  let paintedMarket: MarketId | null = null

  const apply = (update: FrameUpdate) => {
    if (update.connection) connection = update.connection
    for (const market of MARKETS) {
      const change = update.markets[market]
      if (!change) continue
      const painted = markets[market]
      if (change.increments) painted.increments = change.increments
      if (change.lastPrice !== undefined) painted.lastPrice = change.lastPrice
      for (const trade of change.trades) pushPoint(painted.series, trade.time, trade.price)
      if (change.book) applyBookChange(market, change.book)
    }
    dirty = true
  }

  worker.onmessage = (message: MessageEvent<FromWorker>) => {
    const t0 = performance.now()
    pulling = false
    const update = message.data.update
    if (update) {
      apply(update)
      if (update.stats) messages += update.stats.messages
    }
    applyMs += performance.now() - t0
  }
  worker.postMessage({ type: 'start', feed } satisfies ToWorker)

  const frame = (time: number) => {
    const t0 = performance.now()
    raf = requestAnimationFrame(frame)
    // This Frame's messages; the script time is the previous Frame's, measured at its end.
    recordFrame(metrics, time, scriptMs, messages)
    messages = 0
    const { market, theme } = useUi.getState()
    if (theme !== paintedTheme) {
      palette = readPalette(document.documentElement)
      statusPalette = readStatusPalette(document.documentElement)
      paintedTheme = theme
      dirty = true
    }
    if (market !== paintedMarket) {
      paintedMarket = market
      dirty = true
    }
    if (dirty || domChanged) {
      const painted = markets[market]
      if (ctx && palette) {
        const increment = painted.increments?.price ?? null
        paintPriceLine(ctx, size.width, size.height, size.dpr, painted.series, increment, palette)
      }
      const price =
        painted.lastPrice !== null && painted.increments
          ? formatUnits(painted.lastPrice, painted.increments.price)
          : '—'
      if (priceLabel && price !== shownPrice) {
        priceLabel.textContent = price
        shownPrice = price
      }
      paintBook(market, painted.increments, painted.lastPrice)
      if (connectionLabel && connection !== shownConnection) {
        connectionLabel.textContent = connection
        connectionLabel.dataset.state = connection
        shownConnection = connection
      }
      dirty = false
      domChanged = false
    }
    paintStatusBar(metrics, time, statusPalette)
    if (!pulling) {
      pulling = true
      worker.postMessage({ type: 'pull' } satisfies ToWorker)
    }
    scriptMs = performance.now() - t0 + applyMs
    applyMs = 0
  }
  let raf = requestAnimationFrame(frame)

  return {
    /** What the status bar shows, for Stress mode to read. */
    metrics,
    stop() {
      cancelAnimationFrame(raf)
      worker.terminate()
    },
  }
}
