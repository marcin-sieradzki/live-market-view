/// <reference lib="webworker" />
// Runs the Feed, market state and the Session off the main thread (ADR 0004); the view pulls a
// Frame update after each Frame (ADR 0010).
import candlesFixtureUrl from '../fixtures/coinbase-candles-1m.json?url'
import fixtureUrl from '../fixtures/coinbase-60s.ndjson?url'
import { BACKFILL_PAGES, loadBackfill } from './feed/backfill.ts'
import type { MarketId } from './feed/events.ts'
import { startFeed, type Connect, type Feed } from './feed/feed.ts'
import { streamedMarkets } from './market/open-markets.ts'
import { connectFixture, fixtureExchange, realSchedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS, loadIncrements } from './feed/increments.ts'
import { COINBASE_URL, connectSocket } from './feed/socket.ts'
import type { FromWorker, StressSettings, ToWorker, WorkerCrash } from './session/protocol.ts'
import { decodeRecording } from './session/recording-file.ts'
import { createSession } from './session/session.ts'

declare const self: DedicatedWorkerGlobalScope

const session = createSession()
let feed: ToWorker & { type: 'start' } = { type: 'start', feed: 'live', tabs: [] }
/** Stress mode's player, loaded only with `?stress=1` (ADR 0008). */
let stress: import('./stress/stress-worker.ts').StressWorker | null = null
type StressMessage = Extract<
  ToWorker,
  { type: 'stress' | 'wanted' | 'stress-connect' | 'stress-disconnect' | 'events' }
>

/** Stress messages that came before the player was ready, in Stress mode only; the latest settings win. */
const early: StressMessage[] = []

/** The Stress settings last received, for a player started again on a newly loaded file. */
let stressSettings: StressSettings | null = null

const post = (message: FromWorker) => self.postMessage(message)

/** The open Market tabs, and the Feed once it runs (ADR 0018). */
let tabs: MarketId[] = []
/** The Held Markets, from the Paper account as the Session last valued it. */
let held: MarketId[] = []
let running: Feed | null = null
/** The Markets streamed now; each that joins backfills its 1-minute Candles. */
let streamed: MarketId[] = []

function backfill(market: MarketId) {
  void loadBackfill({
    market,
    increments: increments[market],
    pages: BACKFILL_PAGES,
    fetcher: exchange,
    now: Date.now,
    onEvent: session.receive,
  })
}

/** Streams the Open Markets and the Held Markets, and only those (ADR 0018). */
function stream() {
  // Before the Feed starts, it starts with the tabs as they are then.
  if (!running) return
  const next = streamedMarkets(tabs, held)
  for (const market of next) if (!streamed.includes(market)) backfill(market)
  streamed = next
  running?.stream(next)
}

/** The Exchange API and increments the Feed started with: the Paper account catches up from them. */
let exchange: typeof fetch = fetch
let increments = FALLBACK_INCREMENTS

/**
 * The Paper account's chunk, loaded on the first Order or the first live Frame (ADR 0017). It is
 * handed to the Session once the time the tab was closed is caught up from Candles.
 */
let paperLoaded: Promise<void> | null = null
const loadPaper = () => {
  // Trades from here wait for the account, which catches up to a time it reads after this.
  session.paperLoading()
  return (paperLoaded ??= import('./session/trading.ts').then(
    async ({ createPaperDesk, openAccountStorage }) =>
      session.attachPaper(
        await createPaperDesk({
          storage: await openAccountStorage(),
          candles: async (market, from, to) => {
            const { candlesSince } = await import('./feed/trading-candles.ts')
            const fetcher = exchange
            const got = await candlesSince({
              market,
              increments: increments[market],
              from,
              to,
              fetcher,
            })
            return { increments: increments[market], ...got }
          },
        }),
      ),
  ))
}

/** Each Market's last hour of 1-minute closes, for the picker's lines (ADR 0018). */
async function sparklines() {
  // In the trading chunk's Candle fetcher, so the first load carries no second one.
  const { hourCloses } = await import('./feed/trading-candles.ts')
  hourCloses(increments, exchange, Date.now(), (market, closes) =>
    post({ type: 'sparkline', market, closes }),
  )
}

async function trade(data: ToWorker & { type: 'paper' }) {
  // Stress mode plays a Recording through the live state: nothing there is the real Market.
  if (feed.feed === 'stress') {
    post({
      type: 'paper',
      id: data.id,
      result: { filled: false, reason: 'Trading is off in Stress mode.' },
    })
    return
  }
  await loadPaper()
  post({ type: 'paper', id: data.id, result: session.trade(data.command) })
}

/**
 * Stress mode plays a Recording file (`?recording=`, or one loaded later) when there is one, and
 * otherwise the fixture minute recorded in-process (ADR 0008).
 */
async function startStressMode(file?: { name: string; bytes: ArrayBuffer }) {
  const { startStress, fixtureRecording } = await import('./stress/stress-worker.ts')
  let recording = file ? undefined : await fixtureRecording(fixtureUrl, candlesFixtureUrl)
  if (file) {
    try {
      recording = (await decodeRecording(file.bytes)).recording
      post({ type: 'loaded', name: file.name, stress: true })
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      post({ type: 'loaded', name: file.name, error: why })
      if (stress) return
      recording = await fixtureRecording(fixtureUrl, candlesFixtureUrl)
    }
  }
  stress?.stop()
  stress = startStress({ session, post, recording: recording! })
  if (stressSettings) stress.settings(stressSettings)
  for (const message of early.splice(0)) onStressMessage(message)
}

function onStressMessage(data: StressMessage): void {
  // Outside Stress mode there is no player and never will be: nothing to queue for.
  if (feed.feed !== 'stress') return
  if (!stress) {
    early.push(data)
    return
  }
  if (data.type === 'stress') stress.settings((stressSettings = data.settings))
  else if (data.type === 'wanted') stress.wanted(data.wanted)
  else if (data.type === 'stress-connect') stress.connectMain()
  else if (data.type === 'stress-disconnect') stress.disconnectMain()
  else if (data.type === 'events') stress.events(data.events, data.fromMessage)
}

async function start(choice: ToWorker & { type: 'start' }) {
  feed = choice
  tabs = choice.tabs
  if (choice.feed === 'stress') {
    if (!choice.recording) return startStressMode()
    return startStressMode(await fileFrom(choice.recording))
  }
  let connect: Connect
  if (choice.feed === 'fixture') {
    const [text, candles] = await Promise.all(
      [fixtureUrl, candlesFixtureUrl].map(async (url) => (await fetch(url)).text()),
    )
    connect = connectFixture(text!, {
      schedule: realSchedule,
      now: Date.now,
      loop: true,
      ...choice.faults,
    })
    exchange = fixtureExchange(candles!)
  } else {
    increments = await loadIncrements(fetch)
    connect = connectSocket(COINBASE_URL)
  }
  // Each raw Feed message is counted for the status bar before the adapter parses it.
  const counted: Connect = (handlers) =>
    connect({
      ...handlers,
      message(text) {
        session.countMessage()
        handlers.message(text)
      },
    })
  streamed = streamedMarkets(tabs, held)
  running = startFeed(
    {
      connect: counted,
      increments,
      now: Date.now,
      schedule: realSchedule,
      random: Math.random,
      restarted: choice.restarted,
      markets: streamed,
    },
    session.receive,
  )
  // Each Market at once, each paging back one request at a time, well inside the API's limits.
  for (const market of streamed) backfill(market)
}

async function exportRecording() {
  const { buffer } = await session.exportRecording()
  self.postMessage({ type: 'recording', bytes: buffer as ArrayBuffer } satisfies FromWorker, [
    buffer,
  ])
}

/** A Recording file's bytes, from a URL on this site. */
async function fetchFile(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`)
  return response.arrayBuffer()
}

/** Stress mode's file from `?recording=`; empty bytes, which fail to decode, when unreachable. */
async function fileFrom(url: string): Promise<{ name: string; bytes: ArrayBuffer }> {
  const name = url.split('/').pop() || url
  return { name, bytes: await fetchFile(url).catch(() => new ArrayBuffer(0)) }
}

async function load(data: ToWorker & { type: 'load' }) {
  try {
    const bytes = 'url' in data ? await fetchFile(data.url) : data.bytes
    // In Stress mode a loaded file becomes the load it plays, not a Replay.
    if (feed.feed === 'stress') return startStressMode({ name: data.name, bytes })
    session.load(await decodeRecording(bytes), data.name)
    self.postMessage({ type: 'loaded', name: data.name } satisfies FromWorker)
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    self.postMessage({ type: 'loaded', name: data.name, error: why } satisfies FromWorker)
  }
}

self.onmessage = (message: MessageEvent<ToWorker>) => {
  const data = message.data
  switch (data.type) {
    case 'start':
      void start(data)
      break
    case 'replay':
      session.command(data.command)
      break
    case 'tabs':
      tabs = data.tabs
      stream()
      break
    case 'sparklines':
      void sparklines()
      break
    case 'paper':
      void trade(data)
      break
    case 'paper-ticket':
      session.setTicket(data.ticket)
      break
    case 'paper-reset':
      void loadPaper().then(() => session.resetPaper())
      break
    case 'export':
      void exportRecording()
      break
    case 'load':
      void load(data)
      break
    case 'pull': {
      stress?.wanted(data.wanted)
      const update = session.takeFrameUpdate(data.wanted)
      // A Position or resting Order keeps its Market streaming, tab or not (ADR 0018).
      const holding = session.held()
      if (holding.join() !== held.join()) {
        held = holding
        stream()
      }
      // Stress mode's live state is a Recording: the account never sees it (ADR 0017).
      if (update?.connection === 'live' && feed.feed !== 'stress') void loadPaper()
      post({ type: 'update', update })
      break
    }
    case 'crash':
      crash(data.how)
      break
    case 'stress':
    case 'wanted':
    case 'stress-connect':
    case 'stress-disconnect':
    case 'events':
      onStressMessage(data)
      break
    default: {
      const unhandled: never = data
      throw new Error(`Unknown message to the worker: ${JSON.stringify(unhandled)}`)
    }
  }
}

/** Makes the worker fail for Playwright's recovery check; honoured with the fixture Feed only. */
function crash(how: WorkerCrash): void {
  if (feed.feed !== 'fixture') {
    // Ignored on purpose: a live or Stress session must never be crashed from outside.
    return
  }
  if (how === 'throw') throw new Error('Worker crash requested by a test')
  for (;;) {
    // A hang: this worker never answers again, and the main thread restarts it.
  }
}
