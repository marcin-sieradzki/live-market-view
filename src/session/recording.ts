import {
  applyEvent,
  createMarketState,
  MARKETS,
  marketsIn,
  type MarketEvent,
  type MarketId,
  type MarketState,
} from '../market/market-state.ts'
import {
  restoreBooks,
  seedFromSnapshot,
  snapshotBytes,
  takeSnapshot,
  type Snapshot,
} from '../market/snapshot.ts'

/** The Recording is the last 5 minutes, in memory only (ADR 0005). */
export const WINDOW_MS = 5 * 60_000
export const SNAPSHOT_EVERY_MS = 10_000

const TRADE_BUY = 0
const TRADE_SELL = 1
const BOOK_UPDATE = 2
const BOOK_SNAPSHOT = 3
/** A rare event (Connection state, a Gap) kept as it came, in `others`. */
const OTHER = 4

type Column = Uint8Array | Uint16Array | Uint32Array | Int32Array | Float64Array

const LOW = 2 ** 32

/**
 * The events received in one stretch of about 10 s, starting with a Snapshot of the state just
 * before the first of them. The busy events are packed into typed arrays (11 bytes a Level),
 * not kept as the objects or JSON they arrived as.
 */
export interface Chunk {
  id: number
  /** Receive time of the first event, when the Snapshot was taken. */
  start: number
  snapshot: Snapshot
  n: number
  kind: Uint8Array
  market: Uint8Array
  receivedAt: Float64Array
  /** A Book event's sequence number, a Trade's trade id, or an `OTHER` event's index in `others`. */
  ref: Float64Array
  /** A Trade's exchange time (ADR 0013), as ms before or after its receive time. */
  time: Int32Array
  /** Where the event's Levels end in `price`/`size`; a Book event's bids end at `bidEnd`. */
  levelEnd: Uint32Array
  bidEnd: Uint32Array
  levels: number
  /**
   * Ticks in 40 bits, low and high part (ADR 0011); a Trade is one Level. Real Books hold asks at
   * 30,000,000.00 USD, 3e9 ticks, past 32 bits; 2^40 ticks is 10 billion USD.
   */
  priceLow: Uint32Array
  priceHigh: Uint8Array
  /** Size units in 48 bits, low and high part: up to 2.8 million BTC at 1e-8. */
  sizeLow: Uint32Array
  sizeHigh: Uint16Array
  others: MarketEvent[]
}

/**
 * The events of a Session as they arrived, with their receive times, plus a Snapshot every 10 s,
 * rolling over the last 5 minutes (ADR 0005). Increments and backfilled Candles describe the
 * time before the window, so they are kept apart from it.
 */
export interface Recording {
  chunks: Chunk[]
  nextId: number
  end: number
  increments: Partial<Record<MarketId, MarketEvent>>
  backfill: MarketEvent[]
}

export function createRecording(): Recording {
  return { chunks: [], nextId: 0, end: -Infinity, increments: {}, backfill: [] }
}

const EVENTS_AT_FIRST = 1024
const LEVELS_AT_FIRST = 8192

function createChunk(id: number, start: number, snapshot: Snapshot): Chunk {
  return {
    id,
    start,
    snapshot,
    n: 0,
    kind: new Uint8Array(EVENTS_AT_FIRST),
    market: new Uint8Array(EVENTS_AT_FIRST),
    receivedAt: new Float64Array(EVENTS_AT_FIRST),
    ref: new Float64Array(EVENTS_AT_FIRST),
    time: new Int32Array(EVENTS_AT_FIRST),
    levelEnd: new Uint32Array(EVENTS_AT_FIRST),
    bidEnd: new Uint32Array(EVENTS_AT_FIRST),
    levels: 0,
    priceLow: new Uint32Array(LEVELS_AT_FIRST),
    priceHigh: new Uint8Array(LEVELS_AT_FIRST),
    sizeLow: new Uint32Array(LEVELS_AT_FIRST),
    sizeHigh: new Uint16Array(LEVELS_AT_FIRST),
    others: [],
  }
}

function grown<T extends Column>(column: T, need: number): T {
  if (need <= column.length) return column
  const Kind = column.constructor as new (length: number) => T
  const next = new Kind(Math.max(need, column.length * 2))
  next.set(column)
  return next
}

/** Cuts a finished chunk's columns to what they hold. */
function trim(chunk: Chunk): void {
  const { n, levels } = chunk
  chunk.kind = chunk.kind.slice(0, n)
  chunk.market = chunk.market.slice(0, n)
  chunk.receivedAt = chunk.receivedAt.slice(0, n)
  chunk.ref = chunk.ref.slice(0, n)
  chunk.time = chunk.time.slice(0, n)
  chunk.levelEnd = chunk.levelEnd.slice(0, n)
  chunk.bidEnd = chunk.bidEnd.slice(0, n)
  chunk.priceLow = chunk.priceLow.slice(0, levels)
  chunk.priceHigh = chunk.priceHigh.slice(0, levels)
  chunk.sizeLow = chunk.sizeLow.slice(0, levels)
  chunk.sizeHigh = chunk.sizeHigh.slice(0, levels)
}

function pushLevels(chunk: Chunk, pairs: readonly number[]): void {
  const count = pairs.length / 2
  chunk.priceLow = grown(chunk.priceLow, chunk.levels + count)
  chunk.priceHigh = grown(chunk.priceHigh, chunk.levels + count)
  chunk.sizeLow = grown(chunk.sizeLow, chunk.levels + count)
  chunk.sizeHigh = grown(chunk.sizeHigh, chunk.levels + count)
  for (let i = 0; i < pairs.length; i += 2) {
    const price = pairs[i]!
    const size = pairs[i + 1]!
    chunk.priceLow[chunk.levels] = price % LOW
    chunk.priceHigh[chunk.levels] = Math.floor(price / LOW)
    chunk.sizeLow[chunk.levels] = size % LOW
    chunk.sizeHigh[chunk.levels] = Math.floor(size / LOW)
    chunk.levels += 1
  }
}

/** A new kind of market event must be given its place in the Recording before it compiles. */
function unknownEvent(event: never): never {
  throw new Error(`A Recording cannot hold this event: ${JSON.stringify(event)}`)
}

function append(chunk: Chunk, event: MarketEvent): void {
  const i = chunk.n
  chunk.kind = grown(chunk.kind, i + 1)
  chunk.market = grown(chunk.market, i + 1)
  chunk.receivedAt = grown(chunk.receivedAt, i + 1)
  chunk.ref = grown(chunk.ref, i + 1)
  chunk.time = grown(chunk.time, i + 1)
  chunk.levelEnd = grown(chunk.levelEnd, i + 1)
  chunk.bidEnd = grown(chunk.bidEnd, i + 1)
  chunk.receivedAt[i] = event.receivedAt
  switch (event.kind) {
    case 'trade':
      chunk.kind[i] = event.side === 'buy' ? TRADE_BUY : TRADE_SELL
      chunk.market[i] = MARKETS.indexOf(event.market)
      // Market state takes each trade id once (a resubscribe resends some), so it is kept.
      chunk.ref[i] = event.tradeId
      chunk.time[i] = event.time - event.receivedAt
      pushLevels(chunk, [event.price, event.size])
      break
    case 'book':
      chunk.kind[i] = event.snapshot ? BOOK_SNAPSHOT : BOOK_UPDATE
      chunk.market[i] = MARKETS.indexOf(event.market)
      chunk.ref[i] = event.seq
      pushLevels(chunk, event.bids)
      chunk.bidEnd[i] = chunk.levels
      pushLevels(chunk, event.asks)
      break
    case 'backfill':
    case 'heartbeat':
    case 'ticker':
    case 'increments':
    case 'connection':
    case 'streams':
    case 'stale':
      chunk.kind[i] = OTHER
      chunk.ref[i] = chunk.others.length
      chunk.others.push(event)
      break
    default:
      unknownEvent(event)
  }
  chunk.levelEnd[i] = chunk.levels
  chunk.n = i + 1
}

/** Records one live event; call it before the event is applied to `live`, whose Book a Snapshot copies. */
export function record(recording: Recording, event: MarketEvent, live: MarketState): void {
  const { chunks } = recording
  const at = event.receivedAt
  recording.end = Math.max(recording.end, at)
  const current = chunks.at(-1)
  if (!current || at - current.start >= SNAPSHOT_EVERY_MS) {
    if (current) trim(current)
    chunks.push(createChunk(recording.nextId, at, takeSnapshot(live)))
    recording.nextId += 1
    // Keep the newest chunk that starts at or before the window, so the window has a Snapshot.
    while (chunks.length > 1 && chunks[1]!.start <= recording.end - WINDOW_MS) chunks.shift()
  }
  switch (event.kind) {
    // Ticker figures feed the tabs and the picker, which show live in Replay too.
    case 'heartbeat':
    case 'ticker':
      return
    case 'increments':
      recording.increments[event.market] = event
      return
    case 'backfill':
      recording.backfill.push(event)
      return
    case 'trade':
    case 'book':
    case 'connection':
    case 'streams':
    case 'stale':
      append(chunks.at(-1)!, event)
      return
    default:
      unknownEvent(event)
  }
}

/** The receive times the Recording covers, or null before its first event. */
export function recordingSpan(recording: Recording): { start: number; end: number } | null {
  const first = recording.chunks[0]
  if (!first) return null
  const end = recording.end
  return { start: Math.max(first.start, end - WINDOW_MS), end }
}

function priceAt(chunk: Chunk, l: number): number {
  return chunk.priceHigh[l]! * LOW + chunk.priceLow[l]!
}

function sizeAt(chunk: Chunk, l: number): number {
  return chunk.sizeHigh[l]! * LOW + chunk.sizeLow[l]!
}

function decode(chunk: Chunk, i: number): MarketEvent {
  const kind = chunk.kind[i]!
  if (kind === OTHER) return chunk.others[chunk.ref[i]!]!
  const market = MARKETS[chunk.market[i]!]!
  const from = i === 0 ? 0 : chunk.levelEnd[i - 1]!
  const receivedAt = chunk.receivedAt[i]!
  const id = chunk.ref[i]!
  switch (kind) {
    case TRADE_BUY:
    case TRADE_SELL:
      return {
        kind: 'trade',
        seq: 0,
        receivedAt,
        market,
        tradeId: id,
        price: priceAt(chunk, from),
        size: sizeAt(chunk, from),
        side: kind === TRADE_BUY ? 'buy' : 'sell',
        time: receivedAt + chunk.time[i]!,
      }
    case BOOK_SNAPSHOT:
    case BOOK_UPDATE: {
      const pairs = (start: number, end: number) => {
        const out: number[] = []
        for (let l = start; l < end; l += 1) out.push(priceAt(chunk, l), sizeAt(chunk, l))
        return out
      }
      const bidEnd = chunk.bidEnd[i]!
      return {
        kind: 'book',
        seq: id,
        receivedAt,
        market,
        snapshot: kind === BOOK_SNAPSHOT,
        bids: pairs(from, bidEnd),
        asks: pairs(bidEnd, chunk.levelEnd[i]!),
      }
    }
    default:
      // Only a damaged or foreign file holds another code; loading it reports the error.
      throw new Error(`Unknown event code ${kind} in Recording chunk ${chunk.id}.`)
  }
}

/**
 * The Markets a replayed state holds at its Playhead (ADR 0018): those streaming then, or, for a
 * Recording that never recorded which streamed (a version 1 file), those it has data for.
 */
export function marketsAt(state: MarketState): MarketId[] {
  if (state.streamed.length > 0) return state.streamed
  return MARKETS.filter((market) => marketsIn(state).includes(market))
}

/** Every Market the Recording holds at some Playhead, in the order Markets are offered. */
export function recordedMarkets(recording: Recording): MarketId[] {
  const found = new Set<MarketId>()
  for (const chunk of recording.chunks) {
    for (const market of chunk.snapshot.streamed ?? []) found.add(market)
    for (const market of Object.keys(chunk.snapshot.markets) as MarketId[]) found.add(market)
    for (let i = 0; i < chunk.n; i += 1) {
      if (chunk.kind[i] !== OTHER) found.add(MARKETS[chunk.market[i]!]!)
    }
    for (const event of chunk.others) {
      if (event.kind === 'streams') for (const market of event.markets) found.add(market)
    }
  }
  return MARKETS.filter((market) => found.has(market))
}

/** A market state fed from a Recording, and how far into it it has played. */
export interface Replay {
  state: MarketState
  playhead: number
  chunkId: number
  index: number
}

function chunkById(recording: Recording, id: number): Chunk | undefined {
  const first = recording.chunks[0]
  return first ? recording.chunks[id - first.id] : undefined
}

/** False when the Replay's place has rolled out of the window and it must start again. */
export function replayInWindow(replay: Replay, recording: Recording): boolean {
  return chunkById(recording, replay.chunkId) !== undefined
}

/**
 * A new market state at `playhead` (ADR 0005): the Candles before the window as `live` holds
 * them, the window's Trades up to the nearest earlier Snapshot, that Snapshot's Book, then every
 * event up to the Playhead, all through the same market-state code as live.
 */
export function replayFrom(recording: Recording, live: MarketState, playhead: number): Replay {
  const state = createMarketState()
  const span = recordingSpan(recording)
  const { chunks } = recording
  const first = chunks[0]
  if (!span || !first) return { state, playhead, chunkId: 0, index: 0 }
  const at = Math.min(Math.max(playhead, span.start), span.end)
  for (const event of Object.values(recording.increments)) applyEvent(state, event)
  for (const event of recording.backfill) applyEvent(state, event)
  seedFromSnapshot(state, first.snapshot, live)
  let k = 0
  while (k + 1 < chunks.length && chunks[k + 1]!.start <= at) k += 1
  // Candles and Trades need every Trade of the window; the Book only the Snapshot.
  for (let c = 0; c < k; c += 1) {
    const chunk = chunks[c]!
    for (let i = 0; i < chunk.n; i += 1) {
      if (chunk.kind[i] === TRADE_BUY || chunk.kind[i] === TRADE_SELL) {
        applyEvent(state, decode(chunk, i))
      }
    }
  }
  restoreBooks(state, chunks[k]!.snapshot)
  const replay: Replay = { state, playhead: at, chunkId: chunks[k]!.id, index: 0 }
  playTo(replay, recording, at)
  return replay
}

/** Applies the recorded events received up to `playhead`, in the order they arrived. */
export function playTo(replay: Replay, recording: Recording, playhead: number): void {
  let chunk = chunkById(recording, replay.chunkId)
  while (chunk) {
    while (replay.index < chunk.n && chunk.receivedAt[replay.index]! <= playhead) {
      applyEvent(replay.state, decode(chunk, replay.index))
      replay.index += 1
    }
    const next = chunkById(recording, chunk.id + 1)
    if (replay.index < chunk.n || !next || next.start > playhead) break
    chunk = next
    replay.chunkId = next.id
    replay.index = 0
  }
  replay.playhead = playhead
}

/** Bytes the Recording's window holds in typed arrays; rare events add a few objects. */
export function recordingBytes(recording: Recording): number {
  let bytes = 0
  for (const chunk of recording.chunks) {
    bytes += snapshotBytes(chunk.snapshot)
    for (const column of [
      chunk.kind,
      chunk.market,
      chunk.receivedAt,
      chunk.ref,
      chunk.time,
      chunk.levelEnd,
      chunk.bidEnd,
      chunk.priceLow,
      chunk.priceHigh,
      chunk.sizeLow,
      chunk.sizeHigh,
    ]) {
      bytes += column.byteLength
    }
  }
  return bytes
}

/**
 * What the Recording's window holds, as market events in the order they arrived: first the Book
 * of the Snapshot the window starts at (a `book` snapshot per Market that had Levels), then every
 * recorded event received from the window's start on. Stress mode plays these (ADR 0008).
 */
export function recordedEvents(recording: Recording): MarketEvent[] {
  const span = recordingSpan(recording)
  const first = recording.chunks[0]
  if (!span || !first) return []
  const out: MarketEvent[] = []
  for (const [market, saved] of Object.entries(first.snapshot.markets) as [
    MarketId,
    NonNullable<Snapshot['markets'][MarketId]>,
  ][]) {
    const pairs = (side: typeof saved.bids) => {
      const flat: number[] = []
      // Saved worst first; the Feed sends the nearest Level first.
      for (let i = side.prices.length - 1; i >= 0; i -= 1)
        flat.push(side.prices[i]!, side.sizes[i]!)
      return flat
    }
    if (saved.bids.prices.length === 0 && saved.asks.prices.length === 0) continue
    out.push({
      kind: 'book',
      seq: saved.seq,
      receivedAt: span.start,
      market,
      snapshot: true,
      bids: pairs(saved.bids),
      asks: pairs(saved.asks),
    })
  }
  for (const chunk of recording.chunks) {
    for (let i = 0; i < chunk.n; i += 1) {
      if (chunk.receivedAt[i]! < span.start) continue
      out.push(decode(chunk, i))
    }
  }
  return out
}
