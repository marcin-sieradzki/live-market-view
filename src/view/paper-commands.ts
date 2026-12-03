import type {
  ExitsResult,
  OrderResult,
  PaperCommand,
  PaperResult,
  Ticket,
} from '../session/protocol.ts'
import { trading } from './trading-bridge.ts'

let nextId = 1
const waiting = new Map<number, (result: PaperResult) => void>()

/** A restarted worker drops what it was asked: those Orders were never placed. */
export function abandonPaper(): void {
  for (const resolve of waiting.values()) {
    resolve({ filled: false, reason: 'The app restarted before the Order was placed.' })
  }
  waiting.clear()
}

/** Sends an Order, a cancel, a close or a Position's exits to the Paper account in the worker (ADR 0017). */
export function sendPaper(command: PaperCommand & { do: 'exits' }): Promise<ExitsResult>
export function sendPaper(command: Exclude<PaperCommand, { do: 'exits' }>): Promise<OrderResult>
export function sendPaper(command: PaperCommand): Promise<PaperResult> {
  const post = trading.post
  if (!post) return Promise.resolve({ filled: false, reason: 'The app is still starting.' })
  const id = nextId++
  const answer = new Promise<PaperResult>((resolve) => waiting.set(id, resolve))
  post({ type: 'paper', id, command })
  return answer
}

/** The worker's answer to one command. */
export function settlePaper(id: number, result: PaperResult): void {
  waiting.get(id)?.(result)
  waiting.delete(id)
}

/** Back to $10,000 with nothing open; the next Frame update shows it (ADR 0017). */
export function resetPaper(): void {
  trading.post?.({ type: 'paper-reset' })
}

/** What the ticket has typed, for the worker to estimate in every Frame update; null to stop. */
export function sendTicket(ticket: Ticket | null): void {
  trading.post?.({ type: 'paper-ticket', ticket })
}
