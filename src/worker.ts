/// <reference lib="webworker" />
// Runs the Feed, market state and the Session off the main thread (ADR 0004); the view pulls a
// Frame update after each Frame (ADR 0010).
import fixtureUrl from '../fixtures/coinbase-60s.ndjson?url'
import { startFeed, type Connect } from './feed/feed.ts'
import { connectFixture, realSchedule } from './feed/fixture.ts'
import { FALLBACK_INCREMENTS, loadIncrements } from './feed/increments.ts'
import { COINBASE_URL, connectSocket } from './feed/socket.ts'
import type { FromWorker, ToWorker } from './session/protocol.ts'
import { createSession } from './session/session.ts'

declare const self: DedicatedWorkerGlobalScope

const session = createSession()
let feed: ToWorker & { type: 'start' } = { type: 'start', feed: 'live' }

async function start(choice: ToWorker & { type: 'start' }) {
  feed = choice
  let connect: Connect
  let increments = FALLBACK_INCREMENTS
  if (choice.feed === 'fixture') {
    const text = await (await fetch(fixtureUrl)).text()
    connect = connectFixture(text, {
      schedule: realSchedule,
      now: Date.now,
      loop: true,
      ...choice.faults,
    })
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
}

self.onmessage = (message: MessageEvent<ToWorker>) => {
  const data = message.data
  if (data.type === 'start') void start(data)
  else if (data.type === 'pull') {
    self.postMessage({ type: 'update', update: session.takeFrameUpdate() } satisfies FromWorker)
  } else if (feed.feed === 'fixture') {
    if (data.how === 'throw') throw new Error('Worker crash requested by a test')
    for (;;) {
      // A hang: this worker never answers again, and the main thread restarts it.
    }
  }
}
