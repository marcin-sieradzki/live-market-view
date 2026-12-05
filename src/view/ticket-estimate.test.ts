import { beforeEach, describe, expect, it } from 'vitest'
import type { Estimate } from '../session/protocol.ts'
import { estimateFields } from './ticket-estimate.ts'
import { trading } from './trading-bridge.ts'

const steps = { price: '0.01', size: '0.00000001' }
const BTC = 100_000_000

beforeEach(() => {
  trading.markets = { 'BTC-USD': { increments: steps }, 'ETH-USD': { increments: steps } }
})

const resting: Estimate = {
  filled: true,
  market: 'BTC-USD',
  side: 'buy',
  size: BTC / 100,
  price: 9_900_000,
  notional: 990_000_000,
  fee: 198_000,
  levels: 0,
  best: 9_900_000,
  slippage: 0,
  margin: 99_000_000,
  liquidation: 9_009_000,
  rests: BTC / 100,
  position: null,
}

describe('the ticket’s estimate for a limit Order (spec story 11)', () => {
  it('sizes at the limit price and says the whole Order rests at the maker fee', () => {
    expect(estimateFields({ max: null, order: resting })).toMatchObject({
      hint: '≈ 0.01000000 BTC · $990.00',
      price: '99,000.00',
      crossing: 'None: it rests, 0.02% maker',
      fee: '$0.20',
      margin: '$99.00',
      liquidation: '90,090.00',
    })
  })

  it('says how much crosses the Book at the taker fee', () => {
    const crossing = { ...resting, rests: BTC / 200, levels: 2 }
    expect(estimateFields({ max: null, order: crossing }).crossing).toBe(
      '0.005 BTC over 2 Levels at 0.05% taker',
    )
    const whole = { ...resting, rests: 0, levels: 1 }
    expect(estimateFields({ max: null, order: whole }).crossing).toBe(
      'All of it over 1 Level at 0.05% taker',
    )
  })
})
