import { MARKETS, type Increments, type MarketId } from './events.ts'

/** What the Exchange API stated for each Market on 2026-12-04 (docs/coinbase-feed.md). */
export const FALLBACK_INCREMENTS: Record<MarketId, Increments> = {
  'BTC-USD': { price: '0.01', size: '0.00000001' },
  'ETH-USD': { price: '0.01', size: '0.00000001' },
  'ZEC-USD': { price: '0.01', size: '0.00000001' },
  'SOL-USD': { price: '0.01', size: '0.00000001' },
  'XRP-USD': { price: '0.0001', size: '0.000001' },
  'HYPE-USD': { price: '0.01', size: '0.001' },
  'NEAR-USD': { price: '0.0001', size: '0.001' },
  'SUI-USD': { price: '0.0001', size: '0.1' },
  'LINK-USD': { price: '0.001', size: '0.01' },
  'ADA-USD': { price: '0.00001', size: '0.00000001' },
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
  const loaded = await Promise.all(MARKETS.map((market) => loadOne(market, fetcher)))
  return Object.fromEntries(MARKETS.map((market, i) => [market, loaded[i]!])) as Record<
    MarketId,
    Increments
  >
}
