import type { OrderResult, PaperCommand, ToWorker } from '../session/protocol.ts'

let post: ((message: ToWorker) => void) | null = null
let nextId = 1
const waiting = new Map<number, (result: OrderResult) => void>()

/** The frame loop hands over how to reach the worker; a restarted worker drops what was asked. */
export function connectPaper(poster: (message: ToWorker) => void): void {
  post = poster
  for (const resolve of waiting.values()) {
    resolve({ filled: false, reason: 'The app restarted before the Order was placed.' })
  }
  waiting.clear()
}

/** Sends an Order or a close to the Paper account in the worker (ADR 0017). */
export function sendPaper(command: PaperCommand): Promise<OrderResult> {
  if (!post) return Promise.resolve({ filled: false, reason: 'The app is still starting.' })
  const id = nextId++
  const answer = new Promise<OrderResult>((resolve) => waiting.set(id, resolve))
  post({ type: 'paper', id, command })
  return answer
}

/** The worker's answer to one command. */
export function settlePaper(id: number, result: OrderResult): void {
  waiting.get(id)?.(result)
  waiting.delete(id)
}
