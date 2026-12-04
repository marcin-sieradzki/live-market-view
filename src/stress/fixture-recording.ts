// Wiring for Stress mode (ADR 0009: outside the four layers, like src/worker.ts).
import { BACKFILL_PAGES, loadBackfill } from '../feed/backfill.ts'
import { startFeed, type Connect } from '../feed/feed.ts'
import { connectFixture, fixtureExchange } from '../feed/fixture.ts'
import { FALLBACK_INCREMENTS } from '../feed/increments.ts'
import type { Schedule } from '../feed/schedule.ts'
import { applyEvent, createMarketState, type MarketEvent } from '../market/market-state.ts'
import { createRecording, record, type Recording } from '../session/recording.ts'

/** A clock that jumps straight to each next timer, so a minute of Feed records in moments. */
function instantClock(start: number) {
  let now = start
  const pending: { at: number; run: () => void; cancelled: boolean }[] = []
  const schedule: Schedule = (run, ms) => {
    const timer = { at: now + ms, run, cancelled: false }
    pending.push(timer)
    return () => {
      timer.cancelled = true
    }
  }
  return {
    now: () => now,
    schedule,
    /** Runs timers in time order until `done` says stop or none is left. */
    runUntil(done: () => boolean) {
      while (!done()) {
        let next = -1
        for (let i = 0; i < pending.length; i += 1) {
          if (next === -1 || pending[i]!.at < pending[next]!.at) next = i
        }
        if (next === -1) return
        const [timer] = pending.splice(next, 1)
        if (timer!.cancelled) continue
        now = Math.max(now, timer!.at)
        timer!.run()
      }
    },
  }
}

/**
 * Records the fixture minute (`fixtures/coinbase-60s.ndjson`) through the real adapter into a
 * Recording, as live would have, with the fixture's 1m Candles as its backfill. Stress mode plays
 * this when no Recording file is loaded; a loaded file (ticket #9) replaces it, see
 * `stressRecording` in stress-worker.ts.
 */
export async function recordFixture(fixtureText: string, candlesText: string): Promise<Recording> {
  const firstLine = fixtureText.slice(0, fixtureText.indexOf('\t'))
  const clock = instantClock(Number(firstLine))
  const recording = createRecording()
  const live = createMarketState()
  const onEvent = (event: MarketEvent) => {
    record(recording, event, live)
    applyEvent(live, event)
  }
  const exchange = fixtureExchange(candlesText)
  // The fixture holds BTC-USD and ETH-USD only; Stress mode keeps replaying those two (ADR 0018).
  for (const market of ['BTC-USD', 'ETH-USD'] as const) {
    await loadBackfill({
      market,
      increments: FALLBACK_INCREMENTS[market],
      pages: BACKFILL_PAGES,
      fetcher: exchange,
      now: clock.now,
      onEvent,
    })
  }
  const fixture = connectFixture(fixtureText, { schedule: clock.schedule, now: clock.now })
  let ended = false
  // The file's end is not a dropped connection: the adapter never hears of it.
  const connect: Connect = (handlers) =>
    fixture({
      ...handlers,
      close() {
        ended = true
      },
    })
  const feed = startFeed(
    {
      connect,
      increments: FALLBACK_INCREMENTS,
      now: clock.now,
      schedule: clock.schedule,
      random: () => 0,
    },
    onEvent,
  )
  clock.runUntil(() => ended)
  feed.stop()
  return recording
}
