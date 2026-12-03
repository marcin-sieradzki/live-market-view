import {
  MARKETS,
  type ConnectionState,
  type FeedChoice,
  type FixtureFaults,
  type FrameUpdate,
  type FromWorker,
  type Increments,
  type MarketId,
  type ToWorker,
  type WorkerCrash,
} from '../session/protocol.ts'
import { applyBookChange, paintBook, resetBookRows } from './book-table.ts'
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
  /** The Book may be wrong until rebuilt (ADR 0007). */
  stale: boolean
}

/** A worker that answers no pull for this long is taken for dead and restarted. */
const WORKER_TIMEOUT_MS = 10_000
/** Restarts closer together than this wait out the rest, so a worker failing at once can't spin. */
const RESTART_SPACING_MS = 5000

// The DOM the loop writes into, attached by the React shell through ref callbacks.
let canvas: HTMLCanvasElement | null = null
let ctx: CanvasRenderingContext2D | null = null
let size = { width: 0, height: 0, dpr: 1 }
let domChanged = true
let connectionLabel: HTMLElement | null = null
let priceLabel: HTMLElement | null = null
let shownConnection = ''
let shownPrice = ''
let announcer: HTMLElement | null = null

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

/** The one visually hidden live region: Connection state changes and Gaps only (ADR 0014). */
export function attachAnnouncer(element: HTMLElement | null): void {
  announcer = element
}

function announce(lines: string[]): void {
  if (announcer && lines.length > 0) announcer.textContent = lines.join(' ')
}

/**
 * The one animation-frame loop (ADR 0002): it paints from what the worker sent, writes live text
 * straight into the DOM, and asks the worker for the next Frame update after each Frame (ADR 0010).
 * It never touches React state or class names (ADR 0015).
 */
export function startFrameLoop(feed: FeedChoice, faults?: FixtureFaults) {
  const markets = {} as Record<MarketId, Painted>
  for (const market of MARKETS) {
    markets[market] = {
      series: createPriceSeries(),
      increments: null,
      lastPrice: null,
      stale: false,
    }
  }
  let connection: ConnectionState = 'offline'
  /** Markets whose Book a restarted worker has not yet sent; their first rows are rebuilt ones. */
  const awaitingRebuild = new Set<MarketId>()
  let pulling = false
  let pulledAt = 0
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
    const said: string[] = []
    if (update.gaps) said.push('Gap in the feed: the order book is stale until it is rebuilt.')
    if (update.connection && update.connection !== connection) {
      connection = update.connection
      said.push(`Connection ${connection}.`)
    }
    announce(said)
    for (const market of MARKETS) {
      const change = update.markets[market]
      if (!change) continue
      const painted = markets[market]
      if (change.stale !== undefined) painted.stale = change.stale
      // The new worker may have rebuilt the Book before the first pull: rows mean a snapshot.
      else if (change.book && awaitingRebuild.has(market)) painted.stale = false
      if (change.book) awaitingRebuild.delete(market)
      if (change.increments) painted.increments = change.increments
      if (change.lastPrice !== undefined) painted.lastPrice = change.lastPrice
      for (const trade of change.trades) pushPoint(painted.series, trade.time, trade.price)
      if (change.book) applyBookChange(market, change.book)
    }
    dirty = true
  }

  const receive = (message: MessageEvent<FromWorker>) => {
    const t0 = performance.now()
    pulling = false
    const update = message.data.update
    if (update) {
      apply(update)
      if (update.stats) messages += update.stats.messages
    }
    applyMs += performance.now() - t0
  }

  let worker: Worker
  const spawn = (restarted: boolean) => {
    worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = receive
    worker.onerror = (event) => {
      event.preventDefault()
      restart()
    }
    // A restarted worker starts the fixture again without its faults, so it can recover.
    const start: ToWorker = { type: 'start', feed, restarted, faults: restarted ? {} : faults }
    worker.postMessage(start)
    pulling = false
  }

  // The main thread watches the worker and restarts it when it dies (ADR 0007). The Recording
  // lives in the worker and starts again with it; the Books show Stale until rebuilt.
  let restartedAt = -Infinity
  let restartTimer: ReturnType<typeof setTimeout> | undefined
  const restart = () => {
    if (restartTimer !== undefined) return
    worker.onerror = null
    worker.onmessage = null
    worker.terminate()
    pulling = true
    pulledAt = Infinity
    for (const market of MARKETS) {
      markets[market].stale = true
      awaitingRebuild.add(market)
    }
    resetBookRows()
    if (connection !== 'reconnecting') {
      connection = 'reconnecting'
      announce([`Connection ${connection}.`])
    }
    dirty = true
    const wait = Math.max(0, restartedAt + RESTART_SPACING_MS - performance.now())
    restartTimer = setTimeout(() => {
      restartTimer = undefined
      restartedAt = performance.now()
      spawn(true)
    }, wait)
  }
  spawn(false)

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
      paintBook(market, painted.increments, painted.lastPrice, painted.stale)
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
      pulledAt = t0
      worker.postMessage({ type: 'pull' } satisfies ToWorker)
    } else if (t0 - pulledAt > WORKER_TIMEOUT_MS) {
      restart()
    }
    scriptMs = performance.now() - t0 + applyMs
    applyMs = 0
  }
  let raf = requestAnimationFrame(frame)

  return {
    /** What the status bar shows, for Stress mode to read. */
    metrics,
    /** For Playwright, with the fixture Feed only: makes the worker fail as a crash would. */
    crashWorker(how: WorkerCrash) {
      worker.postMessage({ type: 'crash', how } satisfies ToWorker)
    },
    stop() {
      cancelAnimationFrame(raf)
      clearTimeout(restartTimer)
      worker.terminate()
    },
  }
}
