import type { MarketId } from '../session/protocol.ts'

/**
 * Each Market's name, which the Market picker shows and searches. Only the picker uses it, so it
 * loads in the picker's chunk, not the first load (ADR 0018).
 */
export const MARKET_NAMES: Record<MarketId, string> = {
  'BTC-USD': 'Bitcoin',
  'ETH-USD': 'Ether',
  'ZEC-USD': 'Zcash',
  'SOL-USD': 'Solana',
  'XRP-USD': 'XRP',
  'HYPE-USD': 'Hyperliquid',
  'NEAR-USD': 'Near Protocol',
  'SUI-USD': 'Sui',
  'LINK-USD': 'Chainlink',
  'ADA-USD': 'Cardano',
}
