import { baseOf, MARKETS, type MarketId } from '../session/protocol.ts'
import { MARKET_NAMES } from './market-names.ts'

export type PickerFilter = 'all' | 'starred' | 'held'

export interface PickerQuery {
  /** What is typed in the search field. */
  query: string
  filter: PickerFilter
  starred: readonly MarketId[]
  held: readonly MarketId[]
  /** 24h volume in USD, to rank by. */
  volume: (market: MarketId) => number
}

/**
 * The Market picker's rows (ADR 0018): the Markets whose base asset or name the search matches,
 * in the filter, starred Markets first, each part by 24h volume.
 */
export function pickerRows({ query, filter, starred, held, volume }: PickerQuery): MarketId[] {
  const typed = query.trim().toLowerCase()
  const matches = (market: MarketId) =>
    baseOf(market).toLowerCase().startsWith(typed) ||
    MARKET_NAMES[market].toLowerCase().includes(typed)
  const shown = (market: MarketId) =>
    filter === 'starred'
      ? starred.includes(market)
      : filter === 'held'
        ? held.includes(market)
        : true
  const star = (market: MarketId) => (starred.includes(market) ? 0 : 1)
  return MARKETS.filter((market) => shown(market) && matches(market)).sort(
    (a, b) => star(a) - star(b) || volume(b) - volume(a),
  )
}
