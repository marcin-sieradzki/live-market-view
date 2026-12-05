import { describe, expect, it } from 'vitest'
import type { Estimate, Held, PositionValue } from '../session/protocol.ts'
import {
  basisOfEstimate,
  basisOfPosition,
  exitHint,
  exitText,
  pastBreakeven,
  readExit,
  readExitUnit,
  type ExitBasis,
} from './exit-units.ts'

const steps = { price: '0.01', size: '0.00000001' }
const BTC = 100_000_000
const usd = (dollars: number) => Math.round(dollars * 1_000_000)

/** 1 BTC bought at 100.00 as a taker. */
const held: Held = { side: 'long', size: BTC, cost: usd(100), margin: usd(100), fees: usd(0.05) }
const basis: ExitBasis = { fill: 10000, held }

describe('exit units in the ticket and the Edit form (ADR 0019)', () => {
  it('reads a price as before', () => {
    expect(readExit('101.00', 'price', 'Take-profit', basis, steps)).toBe(10100)
    expect(readExit('1,010.5', 'price', 'Take-profit', null, steps)).toBe(101050)
    expect(readExit('101.001', 'price', 'Take-profit', basis, steps)).toEqual({
      reason: 'Type the Take-profit as a price in steps of 0.01.',
    })
  })

  it('reads % as the price move from the fill: +1 is the price up 1%', () => {
    expect(readExit('+1', 'percent', 'Take-profit', basis, steps)).toBe(10100)
    expect(readExit('1%', 'percent', 'Take-profit', basis, steps)).toBe(10100)
    expect(readExit('-2.5', 'percent', 'Stop-loss', basis, steps)).toBe(9750)
    expect(readExit('up a bit', 'percent', 'Stop-loss', basis, steps)).toEqual({
      reason: 'Type the Stop-loss as a % move of the price, such as 1.5 or -1.5.',
    })
  })

  it('reads P&L $ as what the Position makes there after both fees', () => {
    expect(readExit('5', 'pnl', 'Take-profit', basis, steps)).toBe(10510)
    expect(readExit('+$5.00', 'pnl', 'Take-profit', basis, steps)).toBe(10510)
    expect(readExit('-5', 'pnl', 'Stop-loss', basis, steps)).toBe(9510)
    expect(readExit('-500', 'pnl', 'Stop-loss', basis, steps)).toEqual({
      reason: 'No price makes the Stop-loss that P&L.',
    })
  })

  it('reads an empty field as no exit, and needs a fill for % and P&L $', () => {
    expect(readExit(' ', 'pnl', 'Take-profit', null, steps)).toBeNull()
    expect(readExit('5', 'pnl', 'Take-profit', null, steps)).toEqual({
      reason: 'Type a size first: % and P&L $ are worked out from the estimated fill.',
    })
  })

  it('writes a price in each unit, so a field can switch units', () => {
    expect(exitText(10100, 'price', basis, steps)).toBe('101.00')
    expect(exitText(10100, 'percent', basis, steps)).toBe('+1.00')
    expect(exitText(9750, 'percent', basis, steps)).toBe('-2.50')
    // $5 up, less $0.05 and $0.0525: $4.8975.
    expect(exitText(10500, 'pnl', basis, steps)).toBe('+4.90')
    expect(exitText(9510, 'pnl', basis, steps)).toBe('-5.00')
    expect(exitText(null, 'pnl', basis, steps)).toBe('')
    expect(exitText(10500, 'pnl', null, steps)).toBe('')
  })

  it('shows the other two views of what was typed', () => {
    // At 101.00: $1 up, less $0.05 and $0.0505.
    expect(exitHint('+1', 'percent', basis, steps)).toBe('101.00 · +$0.90')
    expect(exitHint('101', 'price', basis, steps)).toBe('+1.00% · +$0.90')
    expect(exitHint('5', 'pnl', basis, steps)).toBe('105.10 · +5.10%')
    expect(exitHint('', 'pnl', basis, steps)).toBe('')
    expect(exitHint('?', 'percent', basis, steps)).toBe('')
    expect(exitHint('101', 'price', null, steps)).toBe('')
  })

  it('converts from the ticket’s estimated fill, or from an open Position’s entry', () => {
    const estimate = { filled: true, price: 10000, position: held } as Estimate
    expect(basisOfEstimate({ max: null, order: estimate })).toEqual(basis)
    expect(basisOfEstimate({ max: null, order: { filled: false, reason: 'No.' } })).toBeNull()
    expect(basisOfEstimate({ max: null, order: { ...estimate, position: null } })).toBeNull()
    const position = { ...held, entry: 10000, fees: usd(0.05) } as PositionValue
    expect(basisOfPosition(position)).toEqual({ fill: 10000, held: position })
  })

  it('remembers the unit, and starts at price', () => {
    expect(readExitUnit('percent')).toBe('percent')
    expect(readExitUnit('pnl')).toBe('pnl')
    expect(readExitUnit(null)).toBe('price')
    expect(readExitUnit('pips')).toBe('price')
  })

  it('offers Stop-loss to breakeven once the Mid price is past Breakeven', () => {
    const at = (side: 'long' | 'short', mid: number | null, breakeven: number | null = 10011) =>
      pastBreakeven({ side, mid, breakeven })
    expect(at('long', 10012)).toBe(true)
    expect(at('long', 10011)).toBe(false)
    expect(at('short', 9988, 9989)).toBe(true)
    expect(at('short', 9990, 9989)).toBe(false)
    expect(at('long', null)).toBe(false)
    expect(at('long', 10012, null)).toBe(false)
  })
})
