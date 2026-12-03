import type { Connect } from './feed.ts'

/** Runs `run` after `ms` and returns a cancel; `setTimeout` in the app, a fake in tests. */
export type Schedule = (run: () => void, ms: number) => () => void

export const realSchedule: Schedule = (run, ms) => {
  const id = setTimeout(run, ms)
  return () => clearTimeout(id)
}

/**
 * A Feed read from a recorded NDJSON file (`<receivedAt ms>\t<message json>` per line) instead of
 * the socket, each message played at its recorded distance from the first.
 */
export function connectFixture(text: string, schedule: Schedule): Connect {
  const lines = text
    .split('\n')
    .filter((line) => line.includes('\t'))
    .map((line) => {
      const tab = line.indexOf('\t')
      return { at: Number(line.slice(0, tab)), message: line.slice(tab + 1) }
    })
  const start = lines[0]?.at ?? 0

  return (handlers) => {
    let closed = false
    let cancel = () => {}
    let next = 0
    const close = () => {
      if (closed) return
      closed = true
      cancel()
      handlers.close()
    }
    const play = (elapsed: number) => {
      while (!closed && next < lines.length && lines[next]!.at - start <= elapsed) {
        handlers.message(lines[next]!.message)
        next += 1
      }
      if (closed) return
      const line = lines[next]
      if (!line) return close()
      const due = line.at - start
      cancel = schedule(() => play(due), due - elapsed)
    }
    cancel = schedule(() => {
      handlers.open()
      play(0)
    }, 0)
    return { send: () => {}, close }
  }
}

const CANDLES_PATH = /\/products\/([A-Z]+-[A-Z]+)\/candles$/
const PAGE_ROWS = 300

/**
 * A stand-in for the Exchange REST API's candles endpoint, answering from a saved file:
 * `{ "<market>": [[time, low, high, open, close, volume], ...newest first] }`.
 */
export function fixtureExchange(text: string): typeof fetch {
  const byMarket = JSON.parse(text) as Record<string, number[][]>
  return async (input) => {
    const url = new URL(String(input))
    const rows = byMarket[CANDLES_PATH.exec(url.pathname)?.[1] ?? '']
    if (!rows) return new Response('{"message":"NotFound"}', { status: 404 })
    const seconds = (name: string, fallback: number) => {
      const value = url.searchParams.get(name)
      return value === null ? fallback : Date.parse(value) / 1000
    }
    const start = seconds('start', -Infinity)
    const end = seconds('end', Infinity)
    const page = rows.filter(([time]) => time! >= start && time! <= end).slice(0, PAGE_ROWS)
    return new Response(JSON.stringify(page))
  }
}
