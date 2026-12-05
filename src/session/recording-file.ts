import { candlesBefore, putCandle, type Building } from '../market/candle-series.ts'
import {
  createMarketState,
  INTERVALS,
  MARKETS,
  marketOf,
  marketsIn,
  type Interval,
  type MarketId,
  type MarketState,
} from '../market/market-state.ts'
import { recordedMarkets, type Chunk, type Recording } from './recording.ts'

/**
 * A Recording saved to a file (ADR 0005), so Stress mode replays the same load on every run
 * (ADR 0008). The file is a fixed header, then a gzipped payload:
 *
 *   bytes 0-3  `LMVR`
 *   bytes 4-5  format version, little-endian (RECORDING_FILE_VERSION)
 *   bytes 6-7  flags: bit 0 set when the payload is gzipped
 *   payload    u32 manifest length, the manifest as JSON, padding to 8 bytes, then every typed
 *              array of the Recording back to back, each at a multiple of 8 bytes
 *
 * The manifest lists the Markets the Recording holds (`markets`, from version 2), so a loaded
 * file's Markets open as tabs (ADR 0018); a version 1 file could hold only BTC-USD and ETH-USD.
 * It holds the rare events, Increments, backfill and Snapshot fields as JSON, and each
 * typed array as `{ "$a": index }` into its `arrays` table. Numbers JSON cannot hold
 * (±Infinity, NaN, -0) are written as `{ "$n": "Infinity" }`.
 */
export const RECORDING_FILE_VERSION = 2
/** What a version 1 file holds: the two Markets on offer before there were more. */
const VERSION_1_MARKETS: MarketId[] = ['BTC-USD', 'ETH-USD']
export const RECORDING_FILE_EXTENSION = '.lmvr'

const MAGIC = 'LMVR'
const HEADER_BYTES = 8
const GZIPPED = 1

/** A Recording loaded from a file, with the Candles live held before its window. */
export interface SavedRecording {
  recording: Recording
  /** Only its Candles are set: what `replayFrom` copies from live (ADR 0005). */
  history: MarketState
  /** The Markets it holds at some Playhead, in the order Markets are offered. */
  markets: MarketId[]
}

const TYPES = {
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int32Array,
  Float64Array,
} as const
type TypeName = keyof typeof TYPES
type Column = Uint8Array | Uint16Array | Uint32Array | Int32Array | Float64Array

/** Each chunk column, the type it must be, and whether it has one entry per event or per Level. */
const COLUMNS = {
  kind: ['Uint8Array', 'events'],
  market: ['Uint8Array', 'events'],
  receivedAt: ['Float64Array', 'events'],
  ref: ['Float64Array', 'events'],
  time: ['Int32Array', 'events'],
  levelEnd: ['Uint32Array', 'events'],
  bidEnd: ['Uint32Array', 'events'],
  priceLow: ['Uint32Array', 'levels'],
  priceHigh: ['Uint8Array', 'levels'],
  sizeLow: ['Uint32Array', 'levels'],
  sizeHigh: ['Uint16Array', 'levels'],
} as const satisfies Record<string, readonly [TypeName, 'events' | 'levels']>
type ColumnName = keyof typeof COLUMNS

/** A history Candle as 9 numbers: start, open, high, low, close, volume, openTime, closeTime, backfilled. */
const CANDLE_FIELDS = 9

function packCandles(candles: Building[]): Float64Array {
  const out = new Float64Array(candles.length * CANDLE_FIELDS)
  candles.forEach((c, i) => {
    out.set(
      [c.start, c.open, c.high, c.low, c.close, c.volume, c.openTime, c.closeTime, +c.backfilled],
      i * CANDLE_FIELDS,
    )
  })
  return out
}

function unpackCandles(packed: Float64Array): Building[] {
  const out: Building[] = []
  for (let i = 0; i + CANDLE_FIELDS <= packed.length; i += CANDLE_FIELDS) {
    const [start, open, high, low, close, volume, openTime, closeTime, backfilled] =
      packed.subarray(i, i + CANDLE_FIELDS)
    out.push({
      start: start!,
      open: open!,
      high: high!,
      low: low!,
      close: close!,
      volume: volume!,
      openTime: openTime!,
      closeTime: closeTime!,
      backfilled: backfilled === 1,
    })
  }
  return out
}

/** Swaps typed arrays for references into `arrays`, and keeps numbers JSON would lose. */
function pack(value: unknown, arrays: Column[]): unknown {
  if (typeof value === 'number') {
    return Number.isFinite(value) && !Object.is(value, -0)
      ? value
      : { $n: Object.is(value, -0) ? '-0' : String(value) }
  }
  if (ArrayBuffer.isView(value)) {
    arrays.push(value as Column)
    return { $a: arrays.length - 1 }
  }
  if (Array.isArray(value)) return value.map((v) => pack(v, arrays))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, v] of Object.entries(value)) if (v !== undefined) out[key] = pack(v, arrays)
    return out
  }
  return value
}

function unpack(value: unknown, arrays: Column[]): unknown {
  if (Array.isArray(value)) return value.map((v) => unpack(v, arrays))
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.$a === 'number') {
      const array = arrays[record.$a]
      if (!array) throw new Error('The Recording file refers to a missing array.')
      return array
    }
    if (typeof record.$n === 'string') return record.$n === '-0' ? -0 : Number(record.$n)
    const out: Record<string, unknown> = {}
    for (const [key, v] of Object.entries(record)) out[key] = unpack(v, arrays)
    return out
  }
  return value
}

interface Manifest {
  markets?: unknown
  end: unknown
  nextId: number
  increments: unknown
  backfill: unknown
  chunks: unknown
  history: unknown
  arrays: { type: TypeName; offset: number; length: number }[]
}

const align8 = (n: number) => Math.ceil(n / 8) * 8

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const body = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(body).arrayBuffer())
}

/**
 * The Recording's window as one file: its chunks cut to what they hold, plus the Candles `live`
 * built before the window, so loading it shows the same Candles as live did.
 */
export async function encodeRecording(
  recording: Recording,
  live: MarketState,
): Promise<Uint8Array> {
  const first = recording.chunks[0]
  const history: Partial<Record<MarketId, Partial<Record<Interval, Float64Array>>>> = {}
  if (first) {
    for (const market of marketsIn(live)) {
      const series: Partial<Record<Interval, Float64Array>> = {}
      for (const interval of INTERVALS) {
        const newest = first.snapshot.markets[market]?.newest[interval]
        const before = newest ? newest.start : -Infinity
        series[interval] = packCandles(
          candlesBefore(live.markets[market]!.candles[interval], before),
        )
      }
      history[market] = series
    }
  }
  const chunks = recording.chunks.map((chunk) => {
    const columns: Partial<Record<ColumnName, Column>> = {}
    for (const name of Object.keys(COLUMNS) as ColumnName[]) {
      const size = COLUMNS[name][1] === 'events' ? chunk.n : chunk.levels
      columns[name] = chunk[name].subarray(0, size)
    }
    return {
      id: chunk.id,
      start: chunk.start,
      n: chunk.n,
      levels: chunk.levels,
      snapshot: chunk.snapshot,
      others: chunk.others,
      columns,
    }
  })
  const arrays: Column[] = []
  const body = pack(
    {
      markets: recordedMarkets(recording),
      end: recording.end,
      nextId: recording.nextId,
      increments: recording.increments,
      backfill: recording.backfill,
      chunks,
      history,
    },
    arrays,
  ) as Omit<Manifest, 'arrays'>
  let offset = 0
  const table = arrays.map((array) => {
    const entry = { type: array.constructor.name as TypeName, offset, length: array.length }
    offset = align8(offset + array.byteLength)
    return entry
  })
  const json = new TextEncoder().encode(JSON.stringify({ ...body, arrays: table }))
  const blobStart = align8(4 + json.byteLength)
  const payload = new Uint8Array(blobStart + offset)
  new DataView(payload.buffer).setUint32(0, json.byteLength, true)
  payload.set(json, 4)
  arrays.forEach((array, i) => {
    payload.set(
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
      blobStart + table[i]!.offset,
    )
  })
  const gzipped = await through(payload, new CompressionStream('gzip'))
  const file = new Uint8Array(HEADER_BYTES + gzipped.byteLength)
  file.set(new TextEncoder().encode(MAGIC), 0)
  const header = new DataView(file.buffer)
  header.setUint16(4, RECORDING_FILE_VERSION, true)
  header.setUint16(6, GZIPPED, true)
  file.set(gzipped, HEADER_BYTES)
  return file
}

function fail(why: string): never {
  throw new Error(`${why[0]!.toUpperCase()}${why.slice(1)}.`)
}

/**
 * Loads a Recording file written by `encodeRecording`. Rejects with an Error that says why when the
 * bytes are not a Recording or come from a newer format version.
 */
export async function decodeRecording(bytes: Uint8Array | ArrayBuffer): Promise<SavedRecording> {
  const file = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (file.byteLength < HEADER_BYTES || new TextDecoder().decode(file.subarray(0, 4)) !== MAGIC) {
    fail('it is not a Recording file: it has no LMVR header')
  }
  const header = new DataView(file.buffer, file.byteOffset, HEADER_BYTES)
  const version = header.getUint16(4, true)
  if (version < 1 || version > RECORDING_FILE_VERSION) {
    fail(
      `it is Recording file version ${version}, and this app reads versions 1 to ${RECORDING_FILE_VERSION}`,
    )
  }
  let payload: Uint8Array
  try {
    const rest = file.slice(HEADER_BYTES)
    payload =
      header.getUint16(6, true) & GZIPPED
        ? await through(rest, new DecompressionStream('gzip'))
        : rest
  } catch {
    fail('its contents are cut short or damaged')
  }
  if (payload.byteLength < 4) fail('its contents are cut short')
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const jsonLength = view.getUint32(0, true)
  if (4 + jsonLength > payload.byteLength) fail('its contents are cut short')
  let manifest: Manifest
  try {
    manifest = JSON.parse(new TextDecoder().decode(payload.subarray(4, 4 + jsonLength))) as Manifest
  } catch {
    fail('its manifest is damaged')
  }
  const blobStart = payload.byteOffset + align8(4 + jsonLength)
  const arrays = (manifest.arrays ?? []).map(({ type, offset, length }) => {
    const Type = TYPES[type]
    if (!Type) fail(`it holds an unknown array type ${type}`)
    const from = blobStart + offset
    if (from + length * Type.BYTES_PER_ELEMENT > payload.byteOffset + payload.byteLength) {
      fail('its contents are cut short')
    }
    return new Type(payload.buffer as ArrayBuffer, from, length) as Column
  })
  const body = unpack(manifest, arrays) as {
    markets?: MarketId[]
    end: number
    nextId: number
    increments: Recording['increments']
    backfill: Recording['backfill']
    chunks: (Omit<Chunk, ColumnName> & { columns: Record<ColumnName, Column> })[]
    history: Partial<Record<MarketId, Partial<Record<Interval, Float64Array>>>>
  }
  if (!Array.isArray(body.chunks) || !Array.isArray(body.backfill)) fail('it has no chunks')
  const chunks: Chunk[] = body.chunks.map(({ columns, ...chunk }) => {
    for (const name of Object.keys(COLUMNS) as ColumnName[]) {
      const [type, per] = COLUMNS[name]
      const column = columns?.[name]
      const size = per === 'events' ? chunk.n : chunk.levels
      if (!(column instanceof TYPES[type]) || column.length !== size)
        fail(`its chunk column ${name} is damaged`)
    }
    return { ...chunk, ...columns } as Chunk
  })
  let markets = VERSION_1_MARKETS
  if (version >= 2) {
    if (!Array.isArray(body.markets) || body.markets.some((m) => !MARKETS.includes(m)))
      fail('its list of Markets is damaged')
    markets = MARKETS.filter((market) => body.markets!.includes(market))
  }
  const history = createMarketState()
  for (const market of MARKETS) {
    for (const interval of INTERVALS) {
      const packed = body.history?.[market]?.[interval]
      if (!packed) continue
      const series = marketOf(history, market).candles[interval]
      for (const candle of unpackCandles(packed)) putCandle(series, candle)
    }
  }
  return {
    recording: {
      chunks,
      nextId: body.nextId,
      end: body.end,
      increments: body.increments ?? {},
      backfill: body.backfill,
    },
    history,
    markets,
  }
}
