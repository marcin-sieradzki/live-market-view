import { MARKETS, type MarketId, type OpenMarkets } from '../session/protocol.ts'

/** The Markets a person chose, kept for their next visit (ADR 0016, 0018). */
export interface SavedMarkets extends OpenMarkets {
  starred: MarketId[]
  /** The Market on screen. */
  market: MarketId
}

export const SAVED_MARKETS_KEY = 'live-market-view:markets'

export function saveMarkets({ tabs, usedAt, starred, market }: SavedMarkets): string {
  return JSON.stringify({ tabs, usedAt, starred, market })
}

const offered = (value: unknown): value is MarketId => MARKETS.includes(value as MarketId)

/** What `saveMarkets` kept, less Markets no longer offered; null for none or a damaged entry. */
export function readSavedMarkets(text: string | null): SavedMarkets | null {
  try {
    const saved = JSON.parse(text ?? 'null') as Partial<Record<keyof SavedMarkets, unknown>> | null
    const tabs = Array.isArray(saved?.tabs) ? saved.tabs.filter(offered) : []
    if (!tabs[0]) return null
    const usedAt: OpenMarkets['usedAt'] = {}
    for (const [market, at] of Object.entries(Object(saved!.usedAt)))
      if (tabs.includes(market as MarketId) && typeof at === 'number')
        usedAt[market as MarketId] = at
    const starred = Array.isArray(saved!.starred) ? saved!.starred.filter(offered) : []
    const market = tabs.includes(saved!.market as MarketId) ? (saved!.market as MarketId) : tabs[0]
    return { tabs, usedAt, starred, market }
  } catch {
    return null
  }
}
