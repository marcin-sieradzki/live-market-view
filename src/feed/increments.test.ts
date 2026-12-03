import { describe, expect, it } from 'vitest'
import { loadIncrements } from './increments.ts'

const product = (quote: string, base: string) =>
  new Response(JSON.stringify({ id: 'X', quote_increment: quote, base_increment: base }))

describe('each Market’s increments', () => {
  it('come from the Exchange API’s product endpoint', async () => {
    const asked: string[] = []
    const increments = await loadIncrements(async (url) => {
      asked.push(String(url))
      return String(url).includes('ETH') ? product('0.05', '0.0001') : product('0.01', '0.00000001')
    })
    expect(asked.sort()).toEqual([
      'https://api.exchange.coinbase.com/products/BTC-USD',
      'https://api.exchange.coinbase.com/products/ETH-USD',
    ])
    expect(increments).toEqual({
      'BTC-USD': { price: '0.01', size: '0.00000001' },
      'ETH-USD': { price: '0.05', size: '0.0001' },
    })
  })

  it('fall back to the known ones when the endpoint fails or answers nonsense', async () => {
    const increments = await loadIncrements(async (url) => {
      if (String(url).includes('ETH')) throw new TypeError('Failed to fetch')
      return new Response('{"message":"NotFound"}', { status: 404 })
    })
    expect(increments).toEqual({
      'BTC-USD': { price: '0.01', size: '0.00000001' },
      'ETH-USD': { price: '0.01', size: '0.00000001' },
    })
  })
})
