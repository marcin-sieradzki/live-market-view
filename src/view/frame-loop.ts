import {
  MARKETS,
  type ConnectionState,
  type FeedChoice,
  type FrameUpdate,
  type FromWorker,
  type Increments,
  type MarketId,
  type SessionStats,
  type ToWorker,
} from '../session/protocol.ts'
import { applyBookChange, bestPrices, bookFading, paintBook } from './book-table.ts'
import { applyDepth, paintDepth } from './depth-chart.ts'
import { createChart } from './chart.ts'
import { createFrameMetrics, recordFrame, watchLongFrames } from './metrics.ts'
import { readPalette, type Palette } from './palette.ts'
import { paintStatusBar, readStatusPalette, showCandlesDrawn } from './status-bar.ts'
import { describeMarket, paintTopBar, topBarFading } from './top-bar.ts'
import { applyTrades, paintTrades } from './trades-table.ts'
import { useUi } from './ui-store.ts'

interface Painted {
  increments: Increments | null
  lastPrice: number | null
  stats: SessionStats
}

// The DOM the loop writes into, attached by the React shell through ref callbacks. The chart's
// canvases are attached in chart.ts.
let domChanged = true
let connectionLabel: HTMLElement | null = null
let shownConnection = ''

let announcer: HTMLElement | null = null

export function attachConnectionLabel(element: HTMLElement | null): void {
  connectionLabel = element
  shownConnection = ''
  domChanged = true
}

/**
 * The one visually hidden, polite live region (ADR 0014): Connection state changes and Gaps on
 * their own, and the P key's summary on demand. Prices, the Book and Trades never go through it.
 */
export function attachAnnouncer(element: HTMLElement | null): void {
  announcer = element
}

function announce(lines: string[]): void {
  if (!announcer || lines.length === 0) return
  let text = lines.join(' ')
  // The same words again (P pressed twice) would not be read; a trailing space makes them new.
  if (announcer.textContent === text) text += '\u00a0'
  announcer.textContent = text
}

/** True when a key press belongs to a text field rather than to the app's shortcuts. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input:not([type=range]), textarea, select'))
  )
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
    markets[market] = {
      increments: null,
      lastPrice: null,
      stats: { open: null, high: null, low: null, volume: 0 },
    }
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
  let paintedPanel = ''

  const apply = (update: FrameUpdate) => {
    if (update.connection) connection = update.connection
    for (const market of MARKETS) {
      const change = update.markets[market]
      if (!change) continue
      const painted = markets[market]
      if (change.increments) painted.increments = change.increments
      if (change.lastPrice !== undefined) painted.lastPrice = change.lastPrice
      if (change.stats) painted.stats = change.stats
      chart.apply(market, change)
      if (change.book) applyBookChange(market, change.book)
      if (change.trades) applyTrades(market, change.trades)
      if (change.depth) applyDepth(market, change.depth)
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

  // P reads the selected Market's one-line summary (ADR 0014).
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'p' && event.key !== 'P') return
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    if (typing(event.target)) return
    const market = useUi.getState().market
    const { increments, lastPrice, stats } = markets[market]
    announce([describeMarket(market, increments, lastPrice, stats, bestPrices(market), connection)])
  }
  document.addEventListener('keydown', onKey)

  const frame = (time: number) => {
    const t0 = performance.now()
    raf = requestAnimationFrame(frame)
    // This Frame's messages; the script time is the previous Frame's, measured at its end.
    recordFrame(metrics, time, scriptMs, messages)
    messages = 0
    const { market, interval, theme, panel } = useUi.getState()
    if (theme !== paintedTheme) {
      palette = readPalette(document.documentElement)
      statusPalette = readStatusPalette(document.documentElement)
      paintedTheme = theme
      dirty = true
    }
    const panelOpened = panel !== paintedPanel
    if (market !== paintedMarket || panelOpened) {
      paintedMarket = market
      paintedPanel = panel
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
    const now = performance.now()
    if (dirty || domChanged || topBarFading(now)) {
      const best = bestPrices(market)
      paintTopBar(market, painted.increments, painted.lastPrice, painted.stats, best, now)
    }
    // A size cell fading out of a flash needs the Book painted every Frame until it is done.
    if (panel === 'book' && (dirty || domChanged || bookFading()))
      paintBook(market, painted.increments, painted.lastPrice, now, !panelOpened)
    if (dirty || domChanged) {
      // Only the open tab is painted; the others catch up when opened.
      if (panel === 'trades') paintTrades(market, painted.increments)
      if (connectionLabel && connection !== shownConnection) {
        connectionLabel.textContent = connection
        connectionLabel.dataset.state = connection
        shownConnection = connection
      }
      dirty = false
      domChanged = false
    }
    // The depth chart repaints itself only when its data, size, theme or Market changed.
    if (panel === 'depth' && palette) paintDepth(market, painted.increments, palette)
    paintStatusBar(metrics, time, statusPalette)
    if (!pulling) {
      pulling = true
      worker.postMessage({ type: 'pull', wanted: { market, panel } } satisfies ToWorker)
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
      document.removeEventListener('keydown', onKey)
      worker.terminate()
    },
  }
}
