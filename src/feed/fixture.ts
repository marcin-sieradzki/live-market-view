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
