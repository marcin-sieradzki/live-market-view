import { MARKETS, type MarketId } from '../feed/events.ts'

/** At most this many Open Markets, unless every one of them is Held (ADR 0018). */
export const MAX_TABS = 4

/** The Market tabs: which are open, left to right, and when each was last shown. */
export interface OpenMarkets {
  tabs: MarketId[]
  /** Wall time each open tab was last opened or shown; a tab never shown since counts as oldest. */
  usedAt: Partial<Record<MarketId, number>>
}

export type TabAction =
  { do: 'open'; market: MarketId; at: number } | { do: 'close'; market: MarketId }

/** A first visit opens BTC-USD and ETH-USD, as the view did before there were tabs. */
export function firstVisit(): OpenMarkets {
  return { tabs: ['BTC-USD', 'ETH-USD'], usedAt: {} }
}

/**
 * Opens or closes a Market tab (seam 8). Opening a fifth closes the least recently used tab that
 * is not Held; if every tab is Held, the fifth opens anyway. The last tab never closes. Pure.
 */
export function changeTabs(
  open: OpenMarkets,
  held: readonly MarketId[],
  action: TabAction,
): OpenMarkets {
  const { market } = action
  const usedAt = { ...open.usedAt }
  if (action.do === 'close') {
    if (open.tabs.length <= 1 || !open.tabs.includes(market)) return open
    delete usedAt[market]
    return { tabs: open.tabs.filter((tab) => tab !== market), usedAt }
  }
  usedAt[market] = action.at
  if (open.tabs.includes(market)) return { tabs: open.tabs, usedAt }
  let tabs = open.tabs
  if (tabs.length >= MAX_TABS) {
    const used = (tab: MarketId) => open.usedAt[tab] ?? -Infinity
    const oldest = tabs
      .filter((tab) => !held.includes(tab))
      .reduce<MarketId | null>((a, b) => (a === null || used(b) < used(a) ? b : a), null)
    if (oldest) {
      tabs = tabs.filter((tab) => tab !== oldest)
      delete usedAt[oldest]
    }
  }
  return { tabs: [...tabs, market], usedAt }
}

/** The Markets whose Book and Trades stream: Open Markets and Held Markets (ADR 0018). */
export function streamedMarkets(tabs: readonly MarketId[], held: readonly MarketId[]): MarketId[] {
  return MARKETS.filter((market) => tabs.includes(market) || held.includes(market))
}
