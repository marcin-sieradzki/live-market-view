/// <reference lib="webworker" />
// Runs the Feed, market state and the Session off the main thread (ADR 0004); the view pulls a
// Frame update after each Frame (ADR 0010).
import candlesFixtureUrl from '../fixtures/coinbase-candles-1m.json?url'
import fixtureUrl from '../fixtures/coinbase-60s.ndjson?url'
import { BACKFILL_PAGES, loadBackfill } from './feed/backfill.ts'
import { MARKETS } from './feed/events.ts'
import { startFeed, type Connect } from './feed/feed.ts'
import { connectFixture, fixtureExchange, realSchedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS, loadIncrements } from './feed/increments.ts'
import { COINBASE_URL, connectSocket } from './feed/socket.ts'
import type { FromWorker, ToWorker } from './session/protocol.ts'
import { decodeRecording } from './session/recording-file.ts'
import { createSession } from './session/session.ts'

declare const self: DedicatedWorkerGlobalScope

const session = createSession()
let feed: ToWorker & { type: 'start' } = { type: 'start', feed: 'live' }

async function start(choice: ToWorker & { type: 'start' }) {
  feed = choice
  let connect: Connect
  let exchange: typeof fetch = fetch
  let increments = FALLBACK_INCREMENTS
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
  startFeed(
    {
      connect: counted,
      increments,
      now: Date.now,
      schedule: realSchedule,
      random: Math.random,
      restarted: choice.restarted,
    },
    session.receive,
  )
  // Both Markets at once, each paging back one request at a time, well inside the API's limits.
  for (const market of MARKETS) {
    void loadBackfill({
      market,
      increments: increments[market],
      pages: BACKFILL_PAGES,
      fetcher: exchange,
      now: Date.now,
      onEvent: session.receive,
    })
  }
}

async function exportRecording() {
  const { buffer } = await session.exportRecording()
  self.postMessage({ type: 'recording', bytes: buffer as ArrayBuffer } satisfies FromWorker, [
    buffer,
  ])
}

async function load(data: ToWorker & { type: 'load' }) {
  try {
    let bytes: ArrayBuffer
    if ('url' in data) {
      const response = await fetch(data.url)
      if (!response.ok) throw new Error(`${data.url} answered ${response.status}.`)
      bytes = await response.arrayBuffer()
    } else {
      bytes = data.bytes
    }
    session.load(await decodeRecording(bytes), data.name)
    self.postMessage({ type: 'loaded', name: data.name } satisfies FromWorker)
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    self.postMessage({ type: 'loaded', name: data.name, error: why } satisfies FromWorker)
  }
}

self.onmessage = (message: MessageEvent<ToWorker>) => {
  const data = message.data
  if (data.type === 'start') void start(data)
  else if (data.type === 'replay') session.command(data.command)
  else if (data.type === 'export') void exportRecording()
  else if (data.type === 'load') void load(data)
  else if (data.type === 'pull') {
    const update = session.takeFrameUpdate(data.wanted)
    self.postMessage({ type: 'update', update } satisfies FromWorker)
  } else if (feed.feed === 'fixture') {
    if (data.how === 'throw') throw new Error('Worker crash requested by a test')
    for (;;) {
      // A hang: this worker never answers again, and the main thread restarts it.
    }
  }
}
