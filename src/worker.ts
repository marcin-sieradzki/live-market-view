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
import type { FeedChoice, FromWorker, ToWorker } from './session/protocol.ts'
import { createSession } from './session/session.ts'

declare const self: DedicatedWorkerGlobalScope

const session = createSession()

async function start(feed: FeedChoice) {
  let connect: Connect
  let exchange: typeof fetch = fetch
  let increments = FALLBACK_INCREMENTS
  if (feed === 'fixture') {
    const [text, candles] = await Promise.all(
      [fixtureUrl, candlesFixtureUrl].map(async (url) => (await fetch(url)).text()),
    )
    connect = connectFixture(text!, realSchedule)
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
  startFeed({ connect: counted, increments, now: Date.now }, session.receive)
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

self.onmessage = (message: MessageEvent<ToWorker>) => {
  const data = message.data
  if (data.type === 'start') void start(data.feed)
  else if (data.type === 'replay') session.command(data.command)
  else self.postMessage({ type: 'update', update: session.takeFrameUpdate() } satisfies FromWorker)
}
