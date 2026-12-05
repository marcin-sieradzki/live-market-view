import { describe, expect, it } from 'vitest'
import type { MarketId } from '../session/protocol.ts'
import { pickerRows } from './picker-rows.ts'

const volume: Partial<Record<MarketId, number>> = {
  'BTC-USD': 900,
  'ETH-USD': 500,
  'SOL-USD': 300,
  'XRP-USD': 200,
  'ADA-USD': 10,
}
const rows = (options: Partial<Parameters<typeof pickerRows>[0]>) =>
  pickerRows({
    query: '',
    filter: 'all',
    starred: [],
    held: [],
    volume: (market) => volume[market] ?? 0,
    ...options,
  })

describe('the Market picker’s rows (ADR 0018)', () => {
  it('lists every Market by 24h volume', () => {
    expect(rows({}).slice(0, 5)).toEqual(['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'ADA-USD'])
    expect(rows({})).toHaveLength(10)
  })

  it('finds a Market by its base asset or its name: `sol` and `solana` both find SOL-USD', () => {
    expect(rows({ query: 'sol' })).toEqual(['SOL-USD'])
    expect(rows({ query: ' Solana ' })).toEqual(['SOL-USD'])
    expect(rows({ query: 'chain' })).toEqual(['LINK-USD'])
    expect(rows({ query: 'nothing' })).toEqual([])
  })

  it('lists starred Markets first, each part by volume', () => {
    expect(rows({ starred: ['ADA-USD', 'SOL-USD'] }).slice(0, 3)).toEqual([
      'SOL-USD',
      'ADA-USD',
      'BTC-USD',
    ])
  })

  it('filters to the starred or the Held Markets', () => {
    expect(rows({ filter: 'starred', starred: ['ADA-USD', 'ETH-USD'] })).toEqual([
      'ETH-USD',
      'ADA-USD',
    ])
    expect(rows({ filter: 'held', held: ['XRP-USD'] })).toEqual(['XRP-USD'])
  })
})
