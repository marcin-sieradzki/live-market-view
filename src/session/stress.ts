import type { Increments, MarketEvent, MarketId } from '../market/market-state.ts'
import { recordedEvents, recordingSpan, type Recording } from './recording.ts'

/** The loads Stress mode plays a Recording at: x1, x10 and x50 its message rate (ADR 0008). */
export const STRESS_LOADS = [1, 10, 50] as const
export type StressLoadRate = (typeof STRESS_LOADS)[number]

/**
 * Stress mode's four switches, each the "before" or the "after" of one change the README measures
 * (ADR 0008). The "after" of each is how the app always runs.
 */
export interface StressSettings {
  load: StressLoadRate
  /** Paint after every Feed message (before), or once per Frame (after, ADRs 0002 and 0010). */
  paint: 'message' | 'frame'
  /** Redraw the whole chart every Frame (before), or only its top layer (after, ADR 0012). */
  chart: 'whole' | 'layers'
  /** Rewrite every Book cell on each paint (before), or only the changed ones (after, ADR 0002). */
  book: 'every' | 'changed'
  /** Parse the Feed on the main thread (before), or in the worker (after, ADR 0004). */
  parse: 'main' | 'worker'
}

export const STRESS_AFTER: StressSettings = {
  load: 1,
  paint: 'frame',
  chart: 'layers',
  book: 'changed',
  parse: 'worker',
}

/** One Feed message to play: its market events, `at` ms after the Recording's start. */
export interface StressMessage {
  at: number
  events: MarketEvent[]
}

/** A Recording as Stress mode plays it: the Feed messages of its window, and what came by REST. */
export interface StressLoad {
  messages: StressMessage[]
  /** The Recording's length in ms: one pass through it at x1. */
  period: number
  increments: Partial<Record<MarketId, Increments>>
  /** 1m Candles from before the Recording, applied once when Stress mode starts. */
  backfill: MarketEvent[]
}

/** Recent Trades the Feed sends on connecting happened this long before the Recording, or more. */
const HISTORY_MS = 1000

function sameMessage(a: MarketEvent, b: MarketEvent): boolean {
  if (a.receivedAt !== b.receivedAt) return false
  if (a.kind === 'trade') return b.kind === 'trade'
  return a.kind === 'book' && b.kind === 'book' && a.seq === b.seq
}

/**
 * The Feed messages a Recording's window was received as (ADR 0008): events that arrived together
 * are one message again, Connection state and Stale are left for the adapter to say anew, and the
 * recent Trades sent on connecting are dropped, since every pass would add them to old Candles.
 */
export function stressLoad(recording: Recording): StressLoad {
  const span = recordingSpan(recording)
  const increments: Partial<Record<MarketId, Increments>> = {}
  for (const event of Object.values(recording.increments)) {
    if (event.kind === 'increments') increments[event.market] = event.increments
  }
  const messages: StressMessage[] = []
  if (!span) return { messages, period: 0, increments, backfill: recording.backfill }
  let last: MarketEvent | null = null
  for (const event of recordedEvents(recording)) {
    if (event.kind !== 'trade' && event.kind !== 'book') continue
    if (event.kind === 'trade' && event.time < span.start - HISTORY_MS) continue
    const open = messages.at(-1)
    if (open && last && sameMessage(last, event)) open.events.push(event)
    else messages.push({ at: event.receivedAt - span.start, events: [event] })
    last = event
  }
  return { messages, period: span.end - span.start, increments, backfill: recording.backfill }
}

const CHOICES: { [K in Exclude<keyof StressSettings, 'load'>]: readonly StressSettings[K][] } = {
  paint: ['message', 'frame'],
  chart: ['whole', 'layers'],
  book: ['every', 'changed'],
  parse: ['main', 'worker'],
}

/**
 * Stress settings named in the page's address (`?stress=1&load=50&paint=message`), so one run can
 * open on any load and switches; anything missing or unknown stays on its "after".
 */
export function stressSettingsFrom(get: (name: string) => string | null): StressSettings {
  const settings = { ...STRESS_AFTER }
  const load = STRESS_LOADS.find((l) => String(l) === get('load'))
  if (load) settings.load = load
  for (const key of Object.keys(CHOICES) as (keyof typeof CHOICES)[]) {
    const value = get(key)
    const choice = CHOICES[key].find((c) => c === value)
    if (choice) Object.assign(settings, { [key]: choice })
  }
  return settings
}
