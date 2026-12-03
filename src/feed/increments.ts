import type { Increments, MarketId } from './events.ts'

/** What the Exchange API stated for both Markets on 2026-12-03 (docs/coinbase-feed.md). */
export const FALLBACK_INCREMENTS: Record<MarketId, Increments> = {
  'BTC-USD': { price: '0.01', size: '0.00000001' },
  'ETH-USD': { price: '0.01', size: '0.00000001' },
}

const PRODUCT_URL = 'https://api.exchange.coinbase.com/products/'
const DECIMAL = /^\d+(\.\d+)?$/

async function loadOne(market: MarketId, fetcher: typeof fetch): Promise<Increments> {
  try {
    const response = await fetcher(PRODUCT_URL + market, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) return FALLBACK_INCREMENTS[market]
    const product = (await response.json()) as {
      quote_increment?: unknown
      base_increment?: unknown
    }
    const { quote_increment: price, base_increment: size } = product
    if (typeof price !== 'string' || typeof size !== 'string') return FALLBACK_INCREMENTS[market]
    if (!DECIMAL.test(price) || !DECIMAL.test(size)) return FALLBACK_INCREMENTS[market]
    return { price, size }
  } catch {
    return FALLBACK_INCREMENTS[market]
  }
}

/** Each Market's tick and size increment from the Exchange REST API (ADR 0003), or the known ones. */
export async function loadIncrements(fetcher: typeof fetch): Promise<Record<MarketId, Increments>> {
  const [btc, eth] = await Promise.all([loadOne('BTC-USD', fetcher), loadOne('ETH-USD', fetcher)])
  return { 'BTC-USD': btc, 'ETH-USD': eth }
}
