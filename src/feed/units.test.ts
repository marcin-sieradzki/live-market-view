import { describe, expect, it } from 'vitest'
import { toUnits, unitsOf } from './units.ts'

describe('a per-increment unit converter', () => {
  it('turns decimal strings into whole increments, as toUnits does', () => {
    const cents = unitsOf('0.01')
    const values = ['56957.68', '1597', '0.07', '56957.685', '0', '56957.6']
    expect(values.map(cents)).toEqual(values.map((v) => toUnits(v, '0.01')))
    expect(values.map(cents)).toEqual([5695768, 159700, 7, 5695769, 0, 5695760])
  })

  it('works for whole and fine increments', () => {
    expect(unitsOf('1')('1200')).toBe(1200)
    expect(unitsOf('0.00000001')('0.00083393')).toBe(83393)
    expect(unitsOf('0.00000001')('1.5')).toBe(150000000)
  })
})
