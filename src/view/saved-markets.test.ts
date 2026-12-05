import { describe, expect, it } from 'vitest'
import { readSavedMarkets, saveMarkets, type SavedMarkets } from './saved-markets.ts'

describe('the Markets kept for the next visit (ADR 0016, 0018)', () => {
  it('round-trips the open tabs, the starred Markets and the Market on screen', () => {
    const saved: SavedMarkets = {
      tabs: ['SOL-USD', 'BTC-USD'],
      usedAt: { 'SOL-USD': 5 },
      starred: ['ADA-USD'],
      market: 'SOL-USD',
    }
    expect(readSavedMarkets(saveMarkets(saved))).toEqual(saved)
  })

  it('gives nothing for a first visit or a damaged entry', () => {
    expect(readSavedMarkets(null)).toBeNull()
    expect(readSavedMarkets('{not json')).toBeNull()
    expect(readSavedMarkets('{"tabs":[],"starred":[],"market":"BTC-USD"}')).toBeNull()
  })

  it('drops Markets no longer offered, and shows the first tab if the one on screen went', () => {
    const text = JSON.stringify({
      tabs: ['DOGE-USD', 'ETH-USD'],
      usedAt: { 'DOGE-USD': 1, 'ETH-USD': 2 },
      starred: ['DOGE-USD', 'SOL-USD'],
      market: 'DOGE-USD',
    })
    expect(readSavedMarkets(text)).toEqual({
      tabs: ['ETH-USD'],
      usedAt: { 'ETH-USD': 2 },
      starred: ['SOL-USD'],
      market: 'ETH-USD',
    })
  })
})
