import { describe, expect, it } from 'vitest'
import { MARKETS } from './events.ts'
import { FALLBACK_INCREMENTS, loadIncrements } from './increments.ts'

const product = (quote: string, base: string) =>
  new Response(JSON.stringify({ id: 'X', quote_increment: quote, base_increment: base }))

describe('each Market’s increments', () => {
  it('come from the Exchange API’s product endpoint, for each of the ten Markets', async () => {
    const asked: string[] = []
    const increments = await loadIncrements(async (url) => {
      asked.push(String(url))
      return String(url).includes('ETH') ? product('0.05', '0.0001') : product('0.01', '0.001')
    })
    expect(asked).toHaveLength(10)
    expect(asked).toContain('https://api.exchange.coinbase.com/products/SOL-USD')
    expect(increments['ETH-USD']).toEqual({ price: '0.05', size: '0.0001' })
    expect(increments['SUI-USD']).toEqual({ price: '0.01', size: '0.001' })
  })

  it('fall back to the known ones when the endpoint fails or answers nonsense', async () => {
    const increments = await loadIncrements(async (url) => {
      if (String(url).includes('ETH')) throw new TypeError('Failed to fetch')
      return new Response('{"message":"NotFound"}', { status: 404 })
    })
    expect(increments['ETH-USD']).toEqual({ price: '0.01', size: '0.00000001' })
    expect(increments['XRP-USD']).toEqual({ price: '0.0001', size: '0.000001' })
    expect(Object.keys(increments)).toEqual([...MARKETS])
    expect(increments).toEqual(FALLBACK_INCREMENTS)
  })
})
