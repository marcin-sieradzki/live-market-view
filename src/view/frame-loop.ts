import {
  MARKETS,
  type ConnectionState,
  type FeedChoice,
  type FixtureFaults,
  type FrameUpdate,
  type FromWorker,
  type Increments,
  type MarketId,
  type SessionClock,
  type SessionStats,
  type StressSettings,
  type ToWorker,
  type WorkerCrash,
} from '../session/protocol.ts'
import {
  applyBookChange,
  bestPrices,
  bookFading,
  clearBookRows,
  paintBook,
  paintBookStale,
  resetBookRows,
} from './book-table.ts'
import { applyDepth, paintDepth } from './depth-chart.ts'
import { createChart } from './chart.ts'
import { createFrameMetrics, recordFrame, watchLongFrames } from './metrics.ts'
import { readPalette, type Palette } from './palette.ts'
import { replayClock } from './replay-clock.ts'
import { connectReplay, flushSeek } from './replay-commands.ts'
import { connectRecordingFiles, saveRecording } from './recording-files.ts'
import { trading } from './trading-bridge.ts'
import {
  paintStatusBar,
  readStatusPalette,
  showCandlesDrawn,
  showMode,
  showRecordingLength,
} from './status-bar.ts'
import { describeMarket, paintTopBar, topBarFading } from './top-bar.ts'
import { applyTrades, clearTrades, paintTrades, resetTrades } from './trades-table.ts'
import { applyTickers, paintTickers } from './tickers.ts'
import { useUi } from './ui-store.ts'
import { setText } from './set-text.ts'

interface Painted {
  increments: Increments | null
  lastPrice: number | null
  stats: SessionStats
  /** The Book may be wrong until rebuilt (ADR 0007). */
  stale: boolean
}

/** A worker that answers no pull for this long is taken for dead and restarted. */
const WORKER_TIMEOUT_MS = 10_000
/** Restarts closer together than this wait out the rest, so a worker failing at once can't spin. */
const RESTART_SPACING_MS = 5000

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

export function announce(lines: string[]): void {
  if (!announcer || lines.length === 0) return
  let text = lines.join(' ')
  // The same words again (P pressed twice) would not be read; a trailing space makes them new.
  if (announcer.textContent === text) text += '\u00a0'
  announcer.textContent = text
}

/** True when a key press belongs to a text field rather than to the app's shortcuts. */
export function typing(target: EventTarget | null): boolean {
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
export function startFrameLoop(
  feed: FeedChoice,
  faults?: FixtureFaults,
  /** A Recording file to replay from the start, for Stress mode (`?recording=`, ADR 0008). */
  recordingUrl?: string,
) {
  const markets = {} as Record<MarketId, Painted>
  const forget = (only?: MarketId) => {
    for (const market of only ? [only] : MARKETS) {
      markets[market] = {
        increments: null,
        lastPrice: null,
        stats: { open: null, high: null, low: null, volume: 0 },
        stale: false,
      }
    }
  }
  forget()
  trading.markets = markets
  const chart = createChart()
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
  // Painting per message: the paints since the last Frame that brought messages.
  let messagePaints = 0
  let applyMs = 0
  let scriptMs = 0
  let paintedTheme: string | null = null
  let paintedMarket: MarketId | null = null
  let paintedPanel = ''
  /** The shown Market's Book was Stale last Frame. */
  let staleBefore = false

  let clock: SessionClock | null = null

  const showClock = (next: SessionClock, reset: boolean) => {
    const before = clock
    clock = next
    const replaying = next.source === 'replay'
    document.documentElement.dataset.source = next.source
    showMode(replaying ? (next.playing ? 'replay' : 'paused') : 'live', next.speed)
    showRecordingLength(next.end - next.start)
    const changed =
      reset ||
      before?.source !== next.source ||
      before.playing !== next.playing ||
      before.speed !== next.speed
    replayClock.publish(next, performance.now(), changed)
    useUi.getState().setReplayMarkets(next.markets ?? null, next.recorded ?? null)
    // The Session goes back to live by itself when the Playhead reaches now.
    if (before?.source !== next.source && useUi.getState().replaying !== replaying) {
      useUi.getState().setReplay({ replaying })
    }
  }

  const apply = (update: FrameUpdate) => {
    // A reset starts the view again from a new state (Replay, a seek, Back to live): what it
    // carries was not news, so nothing is announced.
    if (update.reset) {
      forget()
      clearBookRows()
      clearTrades()
      chart.clear()
    }
    if (update.clock) showClock(update.clock, update.reset === true)
    applyTickers(update)
    const said: string[] = []
    if (update.gaps && !update.reset) {
      said.push('Gap in the feed: the order book is stale until it is rebuilt.')
    }
    if (update.connection && update.connection !== connection) {
      connection = update.connection
      if (!update.reset) said.push(`Connection ${connection}.`)
    }
    if (update.news) trading.news.push(...update.news)
    if (trading.view && trading.news.length > 0) said.push(...trading.view.tell())
    announce(said)
    if (update.account) {
      // The History comes only when a trade closed; keep the one shown until then.
      const { history = trading.account?.history ?? [] } = update.account
      trading.account = { ...update.account, history }
    }
    if (update.estimate !== undefined) trading.estimate = update.estimate
    for (const market of MARKETS) {
      const change = update.markets[market]
      if (!change) continue
      // The Market joined the worker's state again: what was kept of it is dropped.
      if (change.fresh) {
        forget(market)
        clearBookRows(market)
        clearTrades(market)
        chart.clear(market)
        applyDepth(market, { bids: [], asks: [] })
      }
      const painted = markets[market]
      if (change.stale !== undefined) painted.stale = change.stale
      // The new worker may have rebuilt the Book before the first pull: rows mean a snapshot.
      else if (change.book && awaitingRebuild.has(market)) painted.stale = false
      if (change.book) awaitingRebuild.delete(market)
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

  // Stress mode (ADR 0008): the settings last sent to the worker, and the main-thread adapter
  // while parsing on the main thread is switched on.
  let sentStress: StressSettings | null = null
  let sentWanted = ''
  let stressIncrements: Record<MarketId, Increments> | null = null
  let mainParser: import('../stress/stress-main-thread.ts').MainThreadParser | null = null
  let loadingParser = false

  const syncParser = () => {
    const main = sentStress?.parse === 'main'
    if (!main && mainParser) {
      mainParser.stop()
      mainParser = null
    }
    if (!main || mainParser || loadingParser || !stressIncrements) return
    loadingParser = true
    void import('../stress/stress-main-thread.ts').then(({ parseOnMainThread }) => {
      loadingParser = false
      if (sentStress?.parse !== 'main' || mainParser || !stressIncrements) return
      // The increments of the player ready now, which a newly loaded file may have changed.
      mainParser = parseOnMainThread(stressIncrements, (message) => worker.postMessage(message))
    })
  }

  const syncStress = (next: StressSettings | null) => {
    const before = sentStress
    sentStress = next
    sentWanted = ''
    if (!next) return
    // Leaving main-thread parsing closes its connection before the worker parses again.
    if (before?.parse === 'main' && next.parse !== 'main') syncParser()
    worker.postMessage({ type: 'stress', settings: next } satisfies ToWorker)
    syncParser()
  }

  const receive = (message: MessageEvent<FromWorker>) => {
    const data = message.data
    if (data.type === 'recording') return saveRecording(data.bytes)
    if (data.type === 'paper') return trading.view?.reply(data.id, data.result)
    if (data.type === 'sparkline') return trading.sparkline?.(data.market, data.closes)
    if (data.type === 'loaded') {
      const { setReplay, setFileError } = useUi.getState()
      if (data.error) {
        setFileError(`${data.name} could not be loaded: ${data.error}`)
        announce([`${data.name} could not be loaded.`])
      } else if (data.stress) {
        setFileError(null)
        announce([`Stress mode plays ${data.name}.`])
      } else {
        setFileError(null)
        setReplay({ replaying: true, playing: true })
        announce([`Replaying ${data.name}.`])
      }
      return
    }
    const t0 = performance.now()
    switch (data.type) {
      case 'update': {
        if (data.pushed) pulledAt = t0
        else pulling = false
        const update = data.update
        if (update) {
          apply(update)
          if (update.stats) messages += update.stats.messages
        }
        // Stress mode's "before": a paint for every Feed message, not once per Frame.
        if (data.pushed) {
          paint()
          if (update?.stats?.messages) messagePaints += 1
        }
        break
      }
      case 'stress-ready':
        stressIncrements = data.increments
        // A new player (a newly loaded file) dropped the old one's connection without a word:
        // the main-thread adapter connects again now, with the new increments, rather than
        // after its 5 s silence check.
        if (mainParser) {
          mainParser.stop()
          mainParser = null
        }
        syncParser()
        break
      case 'stress-open':
        mainParser?.open()
        break
      case 'raw':
        mainParser?.raw(data.text)
        break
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
    const start: ToWorker = {
      type: 'start',
      feed,
      restarted,
      faults: restarted ? {} : faults,
      // Stress mode plays the file itself rather than replaying it.
      recording: feed === 'stress' ? recordingUrl : undefined,
      tabs: useUi.getState().tabs,
    }
    worker.postMessage(start)
    pulling = false
    // A restarted worker plays Stress mode from scratch: its settings go over again.
    mainParser?.stop()
    mainParser = null
    stressIncrements = null
    sentStress = null
    connectReplay((command) => worker.postMessage({ type: 'replay', command } satisfies ToWorker))
    connectRecordingFiles((message, transfer = []) => worker.postMessage(message, transfer))
    trading.post = (message) => worker.postMessage(message)
    trading.view?.restarted()
    if (recordingUrl && feed !== 'stress') {
      const name = recordingUrl.split('/').pop() || recordingUrl
      worker.postMessage({ type: 'load', name, url: recordingUrl } satisfies ToWorker)
    }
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
    resetTrades()
    chart.reset()
    // The Recording died with the worker (ADR 0007): Replay starts again from the restart.
    clock = null
    document.documentElement.dataset.source = 'live'
    showMode('live', useUi.getState().speed)
    if (useUi.getState().replaying) useUi.getState().setReplay({ replaying: false, playing: true })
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
  // The open tabs decide what streams (ADR 0018); the worker hears of every change.
  useUi.subscribe((state, before) => {
    if (state.tabs !== before.tabs)
      worker.postMessage({ type: 'tabs', tabs: state.tabs } satisfies ToWorker)
  })

  // P reads the selected Market's one-line summary (ADR 0014); / opens the Market picker.
  const onKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    if (typing(event.target)) return
    if (event.key === '/') {
      event.preventDefault()
      return useUi.getState().setPicking(true)
    }
    if (event.key !== 'p' && event.key !== 'P') return
    const market = useUi.getState().market
    const { increments, lastPrice, stats } = markets[market]
    announce([describeMarket(market, increments, lastPrice, stats, bestPrices(market), connection)])
  }
  document.addEventListener('keydown', onKey)

  /** Paints the chart, top bar and side panel from what the worker sent. */
  const paint = () => {
    const { market, interval, theme, panel, stress } = useUi.getState()
    if (theme !== paintedTheme) {
      palette = readPalette(document.documentElement)
      statusPalette = readStatusPalette(document.documentElement)
      paintedTheme = theme
      dirty = true
    }
    // A new tab or Market: everything repaints, and nothing flashes for it.
    const panelOpened = panel !== paintedPanel || market !== paintedMarket
    if (panelOpened) {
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
        connection === 'live' && clock?.source !== 'replay',
        performance.now(),
        stress?.chart === 'whole',
      )
      showCandlesDrawn(chart.visible(), chart.total(market, interval))
    }
    const now = performance.now()
    if (dirty || domChanged || topBarFading(now)) {
      const best = bestPrices(market)
      paintTopBar(market, painted.increments, painted.lastPrice, painted.stats, best, now)
    }
    // A size cell fading out of a flash needs the Book painted every Frame until it is done. Sizes
    // that changed while the tab was closed, or that a rebuild after Stale brought, don't flash.
    const flash = !panelOpened && !painted.stale && !staleBefore
    staleBefore = painted.stale
    if (panel === 'book' && (dirty || domChanged || bookFading()))
      paintBook(market, painted.increments, painted.lastPrice, now, flash, stress?.book === 'every')
    if (dirty || domChanged) {
      paintBookStale(painted.stale)
      // Only the open tab is painted; the others catch up when opened.
      if (panel === 'trades') paintTrades(market, painted.increments)
      if (connectionLabel && connection !== shownConnection) {
        setText(connectionLabel, connection)
        connectionLabel.dataset.state = connection
        shownConnection = connection
      }
      dirty = false
      domChanged = false
    }
    paintTickers()
    // The Paper account is valued against live whatever the view shows (ADR 0017).
    trading.view?.paint()
    // The trading UI loads after the first live Frame has painted (ADR 0017).
    if (connection === 'live' && !useUi.getState().trading) useUi.setState({ trading: true })
    // The depth chart repaints itself only when its data, size, theme or Market changed.
    if (panel === 'depth' && palette) paintDepth(market, painted.increments, palette)
  }

  const frame = (time: number) => {
    const t0 = performance.now()
    raf = requestAnimationFrame(frame)
    // This Frame's messages; the script time is the previous Frame's, measured at its end.
    const { market, panel, stress } = useUi.getState()
    if (sentStress?.paint === 'message')
      recordFrame(metrics, time, scriptMs, messages, messagePaints)
    else recordFrame(metrics, time, scriptMs, messages)
    messages = 0
    messagePaints = 0
    if (stress !== sentStress) syncStress(stress)
    const perMessage = stress?.paint === 'message'
    // Painting per message, the worker pushes an update after each Feed message and the paint
    // follows it (in `receive`); the Frame only measures.
    if (!perMessage) paint()
    paintStatusBar(metrics, time, statusPalette)
    if (perMessage) {
      flushSeek()
      const wanted = `${market} ${panel}`
      if (wanted !== sentWanted) {
        sentWanted = wanted
        worker.postMessage({ type: 'wanted', wanted: { market, panel } } satisfies ToWorker)
      }
      pulledAt = t0
    } else if (!pulling) {
      flushSeek()
      pulling = true
      pulledAt = t0
      worker.postMessage({ type: 'pull', wanted: { market, panel } } satisfies ToWorker)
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
      document.removeEventListener('keydown', onKey)
      clearTimeout(restartTimer)
      worker.terminate()
    },
  }
}
