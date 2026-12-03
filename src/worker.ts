/// <reference lib="webworker" />
// Runs the Feed, market state and the Session off the main thread (ADR 0004); the view pulls a
// Frame update after each Frame (ADR 0010).
import fixtureUrl from '../fixtures/coinbase-60s.ndjson?url'
import { startFeed, type Connect } from './feed/feed.ts'
import { connectFixture, realSchedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS, loadIncrements } from './feed/increments.ts'
import { COINBASE_URL, connectSocket } from './feed/socket.ts'
import type { FeedChoice, FromWorker, ToWorker } from './session/protocol.ts'
import { createSession } from './session/session.ts'

declare const self: DedicatedWorkerGlobalScope

const session = createSession()

async function start(feed: FeedChoice) {
  let connect: Connect
  let increments = FALLBACK_INCREMENTS
  if (feed === 'fixture') {
    const text = await (await fetch(fixtureUrl)).text()
    connect = connectFixture(text, realSchedule)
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
}

self.onmessage = (message: MessageEvent<ToWorker>) => {
  const data = message.data
  if (data.type === 'start') void start(data.feed)
  else self.postMessage({ type: 'update', update: session.takeFrameUpdate() } satisfies FromWorker)
}
