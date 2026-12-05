import { PAGE_ROWS, PRODUCT_URL, parseRows } from './backfill.ts'
import { MARKETS, type Candle, type Increments, type MarketId } from './events.ts'

const MINUTE = 60_000
/** At most this many requests a Market: 48 × 300 minutes is ten days closed (ADR 0017). */
export const CATCH_UP_PAGES = 48

export interface CandlesSinceOptions {
  market: MarketId
  increments: Increments
  /** Wall times, ms: the save, and now. */
  from: number
  to: number
  fetcher: typeof fetch
  pages?: number
}

/**
 * Loaded only with the worker's trading chunk (its name keeps it under the trading cap). The
 * Exchange API's 1-minute Candles from the minute of `from` to `to`, oldest first, paging
 * forward 300 at a time, for catching up the time the tab was closed (ADR 0017) and for the
 * Market picker's 1-hour lines (ADR 0018). Stops at the
 * first failure or the page cap with what it has, and says it is not complete.
 */
export async function candlesSince(
  options: CandlesSinceOptions,
): Promise<{ candles: Candle[]; complete: boolean }> {
  const { market, increments, to, fetcher, pages = CATCH_UP_PAGES } = options
  const candles: Candle[] = []
  let start = Math.floor(options.from / MINUTE) * MINUTE
  for (let page = 0; start <= to; page += 1) {
    if (page === pages) return { candles, complete: false }
    const end = start + (PAGE_ROWS - 1) * MINUTE
    const url =
      `${PRODUCT_URL}${market}/candles?granularity=60` +
      `&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(8000) })
      const rows = response.ok ? parseRows(await response.json(), increments) : null
      if (!rows) return { candles, complete: false }
      candles.push(...rows)
    } catch {
      return { candles, complete: false }
    }
    start = end + MINUTE
  }
  return { candles, complete: true }
}

/**
 * Each Market's 1-minute closes for the last hour, in ticks, for the Market picker's lines
 * (ADR 0018): one request a Market, each sent as it comes; a failed one sends none.
 */
export function hourCloses(
  increments: Record<MarketId, Increments>,
  fetcher: typeof fetch,
  to: number,
  send: (market: MarketId, closes: number[]) => void,
): void {
  for (const market of MARKETS) {
    void candlesSince({
      market,
      increments: increments[market],
      from: to - 60 * MINUTE,
      to,
      fetcher,
      pages: 1,
    }).then(({ candles }) =>
      send(
        market,
        candles.slice(-60).map((c) => c.close),
      ),
    )
  }
}
