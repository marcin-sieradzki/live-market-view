import { describe, expect, it } from 'vitest'
import { parsePrice } from './money.ts'

describe('a typed limit price', () => {
  it('becomes whole ticks of the price increment', () => {
    expect(parsePrice('101,250.50', '0.01')).toBe(10_125_050)
    expect(parsePrice(' $99 ', '0.01')).toBe(9900)
    expect(parsePrice('99.100', '0.01')).toBe(9910)
    expect(parsePrice('3500.5', '0.5')).toBe(7001)
  })

  it('is refused when it is not a number or falls between ticks', () => {
    expect(parsePrice('', '0.01')).toBeNull()
    expect(parsePrice('abc', '0.01')).toBeNull()
    expect(parsePrice('99.995', '0.01')).toBeNull()
    expect(parsePrice('3500.25', '0.5')).toBeNull()
  })
})
