import { describe, expect, it } from 'vitest'
import { changeTabs, firstVisit, MAX_TABS, streamedMarkets } from './open-markets.ts'

describe('Open Markets (seam 8, ADR 0018)', () => {
  it('opens BTC-USD and ETH-USD on a first visit', () => {
    expect(firstVisit().tabs).toEqual(['BTC-USD', 'ETH-USD'])
  })

  it('opens a new Market as a tab at the end, up to 4', () => {
    let open = firstVisit()
    open = changeTabs(open, [], { do: 'open', market: 'SOL-USD', at: 10 })
    open = changeTabs(open, [], { do: 'open', market: 'XRP-USD', at: 20 })
    expect(open.tabs).toEqual(['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD'])
    expect(MAX_TABS).toBe(4)
  })

  it('opening a Market already open only marks it used', () => {
    const open = changeTabs(firstVisit(), [], { do: 'open', market: 'BTC-USD', at: 50 })
    expect(open.tabs).toEqual(['BTC-USD', 'ETH-USD'])
    expect(open.usedAt['BTC-USD']).toBe(50)
  })

  it('opening a fifth closes the least recently used tab', () => {
    let open = firstVisit()
    for (const [market, at] of [
      ['SOL-USD', 10],
      ['XRP-USD', 20],
      ['BTC-USD', 30],
      ['ETH-USD', 40],
    ] as const)
      open = changeTabs(open, [], { do: 'open', market, at })
    // SOL-USD was used longest ago.
    open = changeTabs(open, [], { do: 'open', market: 'ADA-USD', at: 50 })
    expect(open.tabs).toEqual(['BTC-USD', 'ETH-USD', 'XRP-USD', 'ADA-USD'])
    expect(open.usedAt['SOL-USD']).toBeUndefined()
  })

  it('never closes a Held tab to make room, and opens a fifth when all four are Held', () => {
    let open = firstVisit()
    open = changeTabs(open, [], { do: 'open', market: 'SOL-USD', at: 10 })
    open = changeTabs(open, [], { do: 'open', market: 'XRP-USD', at: 20 })
    // BTC-USD and ETH-USD were never used since; both are Held, so SOL-USD goes.
    const held = ['BTC-USD', 'ETH-USD'] as const
    const next = changeTabs(open, held, { do: 'open', market: 'ADA-USD', at: 30 })
    expect(next.tabs).toEqual(['BTC-USD', 'ETH-USD', 'XRP-USD', 'ADA-USD'])
    const allHeld = ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD'] as const
    const fifth = changeTabs(open, allHeld, { do: 'open', market: 'ADA-USD', at: 30 })
    expect(fifth.tabs).toEqual(['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'ADA-USD'])
  })

  it('closes a tab, but never the last one', () => {
    let open = changeTabs(firstVisit(), [], { do: 'close', market: 'BTC-USD' })
    expect(open.tabs).toEqual(['ETH-USD'])
    open = changeTabs(open, [], { do: 'close', market: 'ETH-USD' })
    expect(open.tabs).toEqual(['ETH-USD'])
  })

  it('streams the open tabs and the Held Markets, each once, in the order Markets are offered', () => {
    expect(streamedMarkets(['SOL-USD', 'BTC-USD'], ['ADA-USD', 'BTC-USD'])).toEqual([
      'BTC-USD',
      'SOL-USD',
      'ADA-USD',
    ])
  })
})
