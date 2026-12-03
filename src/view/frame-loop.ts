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
import { createChart } from './chart.ts'
import { formatUnits } from './format.ts'
import { createFrameMetrics, recordFrame, watchLongFrames } from './metrics.ts'
import { readPalette, type Palette } from './palette.ts'
import { paintStatusBar, readStatusPalette, showCandlesDrawn } from './status-bar.ts'
import { useUi } from './ui-store.ts'

interface Painted {
  increments: Increments | null
  lastPrice: number | null
}

// The DOM the loop writes into, attached by the React shell through ref callbacks. The chart's
// canvases are attached in chart.ts.
let domChanged = true
let connectionLabel: HTMLElement | null = null
let priceLabel: HTMLElement | null = null
let shownConnection = ''
let shownPrice = ''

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
    markets[market] = { increments: null, lastPrice: null }
  }
  const chart = createChart()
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
      chart.apply(market, change)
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
    const { market, interval, theme } = useUi.getState()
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
    const painted = markets[market]
    // The chart decides itself whether its base canvas needs a redraw (ADR 0012).
    if (palette) {
      chart.paint(
        market,
        interval,
        painted.increments,
        palette,
        connection === 'live',
        performance.now(),
      )
      showCandlesDrawn(chart.visible(), chart.total(market, interval))
    }
    if (dirty || domChanged) {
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
