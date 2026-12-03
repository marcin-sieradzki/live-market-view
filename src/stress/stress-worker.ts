// Wiring for Stress mode in the worker (ADR 0009: outside the four layers, like src/worker.ts).
import { MARKETS, type Increments, type MarketId } from '../feed/events.ts'
import { startFeed, type Connect, type Connection, type Feed } from '../feed/feed.ts'
import { FALLBACK_INCREMENTS } from '../feed/increments.ts'
import { realSchedule } from '../feed/schedule.ts'
import { connectStress } from '../feed/stress-feed.ts'
import type { MarketEvent } from '../market/market-state.ts'
import type { FromWorker, StressSettings, Wanted } from '../session/protocol.ts'
import type { Recording } from '../session/recording.ts'
import type { Session } from '../session/session.ts'
import { STRESS_AFTER, stressLoad } from '../session/stress.ts'
import { recordFixture } from './fixture-recording.ts'

/**
 * The Recording Stress mode plays when no Recording file is given (ADR 0008): the fixture minute,
 * recorded in-process. A file from `?recording=` or the load button replaces it (src/worker.ts).
 */
export async function fixtureRecording(fixtureUrl: string, candlesUrl: string): Promise<Recording> {
  const [fixture, candles] = await Promise.all(
    [fixtureUrl, candlesUrl].map(async (url) => (await fetch(url)).text()),
  )
  return recordFixture(fixture!, candles!)
}

export interface StressWorkerOptions {
  session: Session
  post: (message: FromWorker) => void
  recording: Recording
}

/**
 * Plays a Recording through the worker's Session at Stress mode's load, with its switches
 * (ADR 0008). Parsing in the worker runs the adapter here; parsing on the main thread sends the
 * raw messages over, and the main thread sends back the events it read. Painting per message
 * pushes a Frame update after every Feed message instead of waiting for the pull.
 */
export function startStress({ session, post, recording }: StressWorkerOptions) {
  const load = stressLoad(recording)
  const increments = { ...FALLBACK_INCREMENTS } as Record<MarketId, Increments>
  for (const market of MARKETS) {
    const recorded = load.increments[market]
    if (recorded) increments[market] = recorded
  }
  // Backfill came by REST before the Recording; it is received now, so the window starts now.
  for (const event of load.backfill) session.receive({ ...event, receivedAt: Date.now() })
  const stress = connectStress(
    { messages: load.messages, period: load.period, increments },
    { schedule: realSchedule, now: Date.now, load: STRESS_AFTER.load },
  )
  let settings = STRESS_AFTER
  let stopped = false
  let wanted: Wanted | undefined
  let workerFeed: Feed | null = null
  let relay: Connection | null = null

  /** After each Feed message: painting per message gets its Frame update now. */
  const afterMessage = () => {
    if (stopped || settings.paint !== 'message') return
    const update = session.takeFrameUpdate(wanted)
    if (update) post({ type: 'update', update, pushed: true })
  }

  const parseHere = () => {
    const connect: Connect = (handlers) =>
      stress.connect({
        ...handlers,
        message(text) {
          session.countMessage()
          handlers.message(text)
          afterMessage()
        },
      })
    workerFeed = startFeed(
      { connect, increments, now: Date.now, schedule: realSchedule, random: Math.random },
      session.receive,
    )
  }
  const stopParsingHere = () => {
    workerFeed?.stop()
    workerFeed = null
  }
  const closeRelay = () => {
    const open = relay
    relay = null
    open?.close()
  }

  parseHere()
  post({ type: 'stress-ready', increments })

  return {
    settings(next: StressSettings) {
      const before = settings
      settings = next
      if (next.load !== before.load) stress.setLoad(next.load)
      if (next.parse === before.parse) return
      if (next.parse === 'worker') {
        closeRelay()
        parseHere()
      } else {
        stopParsingHere()
      }
    },
    wanted(next: Wanted) {
      wanted = next
    },
    /** The main thread's adapter opens a connection: the raw messages go over to it. */
    connectMain() {
      closeRelay()
      if (settings.parse !== 'main') return
      relay = stress.connect({
        open: () => post({ type: 'stress-open' }),
        message: (text) => post({ type: 'raw', text }),
        close: () => {},
      })
    },
    disconnectMain: closeRelay,
    /** Stops playing, for a newly loaded Recording to take over. */
    stop() {
      stopParsingHere()
      closeRelay()
      stopped = true
    },
    /** Events from the main thread's adapter; `fromMessage` when read from one raw message. */
    events(events: MarketEvent[], fromMessage: boolean) {
      if (fromMessage) session.countMessage()
      for (const event of events) session.receive(event)
      if (fromMessage) afterMessage()
    },
  }
}

export type StressWorker = ReturnType<typeof startStress>
