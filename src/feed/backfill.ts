import type { Candle, Increments, MarketEvent, MarketId } from './events.ts'
import { toUnits } from './units.ts'

export const PRODUCT_URL = 'https://api.exchange.coinbase.com/products/'
const MINUTE_S = 60
/** Pages fetched on load: 3,000 1m Candles, about two days (ADR 0006). */
export const BACKFILL_PAGES = 10
/** The most rows the Exchange API returns for one request. */
export const PAGE_ROWS = 300

export interface BackfillOptions {
  market: MarketId
  increments: Increments
  /** Requests to make, newest page first; 10 pages give 3,000 1m Candles (ADR 0006). */
  pages: number
  fetcher: typeof fetch
  now: () => number
  onEvent: (event: MarketEvent) => void
}

function places(increment: string): number {
  const dot = increment.indexOf('.')
  return dot === -1 ? 0 : increment.length - dot - 1
}

/** The API states prices and volume as JSON numbers; fixed to the increment's places first. */
function units(value: number, increment: string): number {
  return toUnits(value.toFixed(places(increment)), increment)
}

/** Rows of `[time, low, high, open, close, volume]`, newest first, as Candles oldest first. */
export function parseRows(body: unknown, increments: Increments): Candle[] | null {
  if (!Array.isArray(body)) return null
  const candles: Candle[] = []
  for (const row of body as unknown[]) {
    if (!Array.isArray(row) || row.length < 6) return null
    const values = row.slice(0, 6) as unknown[]
    if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) return null
    const [time, low, high, open, close, volume] = values as number[]
    candles.push({
      start: time! * 1000,
      open: units(open!, increments.price),
      high: units(high!, increments.price),
      low: units(low!, increments.price),
      close: units(close!, increments.price),
      volume: units(volume!, increments.size),
    })
  }
  return candles.sort((a, b) => a.start - b.start)
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString()

/**
 * Fetches 1m Candles from the Exchange REST API (ADR 0003), paging back from the newest, and
 * emits one `backfill` event per page. Stops quietly at the first failure: the chart then opens
 * with fewer Candles, and the Trades still build their own.
 */
export async function loadBackfill(options: BackfillOptions): Promise<void> {
  const { market, increments, fetcher, now, onEvent } = options
  const base = `${PRODUCT_URL}${market}/candles?granularity=${MINUTE_S}`
  let url = base
  for (let page = 0; page < options.pages; page += 1) {
    let candles: Candle[] | null
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(8000) })
      if (!response.ok) return
      candles = parseRows(await response.json(), increments)
    } catch {
      return
    }
    const oldest = candles?.[0]
    if (!candles || !oldest) return
    onEvent({ kind: 'backfill', receivedAt: now(), market, candles })
    const end = oldest.start / 1000 - MINUTE_S
    url = `${base}&start=${iso(end - (PAGE_ROWS - 1) * MINUTE_S)}&end=${iso(end)}`
  }
}
