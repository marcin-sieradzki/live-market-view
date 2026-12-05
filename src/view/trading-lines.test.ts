import { describe, expect, it } from 'vitest'
import type { AccountView, Increments, PositionValue } from '../session/protocol.ts'
import type { ChartLayout } from './chart-painter.ts'
import { chartLines, paintLines, spread, type LineColours } from './trading-lines.ts'

const steps: Increments = { price: '0.01', size: '0.00000001' }

const long: PositionValue = {
  market: 'BTC-USD',
  side: 'long',
  size: 3_090_000,
  leverage: 3,
  entry: 9_708_950,
  mid: 9_706_250,
  margin: 1_000_000_000,
  cost: 3_000_065_550,
  fees: 1_500_033,
  unrealised: -830_000,
  liquidation: 6_505_159,
  takeProfit: 9_747_800,
  stopLoss: 9_679_800,
  atTakeProfit: 10_500_000,
  atStopLoss: -10_510_000,
  breakeven: 9_718_665,
}

function account(positions: PositionValue[], orders: AccountView['orders'] = []): AccountView {
  const stats = {} as AccountView['stats']
  return { balance: 0, equity: 0, unrealised: 0, positions, orders, history: [], stats }
}

describe('the Paper account’s lines on the chart (ADR 0017)', () => {
  it('draws a Position’s entry, Take-profit, Stop-loss and liquidation, with what each would make after fees', () => {
    expect(chartLines(account([long]), 'BTC-USD', steps)).toEqual([
      { kind: 'liquidation', price: 6_505_159, label: 'Liquidation', tag: 'LIQ' },
      { kind: 'stop-loss', price: 9_679_800, label: 'Stop-loss -$10.51', tag: 'SL' },
      { kind: 'take-profit', price: 9_747_800, label: 'Take-profit +$10.50', tag: 'TP' },
      { kind: 'entry', price: 9_708_950, label: 'Long 0.03090 BTC · 3x', tag: 'ENTRY' },
    ])
  })

  it('works out a short’s exits the other way round, and leaves out what is unset', () => {
    const short: PositionValue = {
      ...long,
      side: 'short',
      leverage: 1,
      takeProfit: 9_679_800,
      stopLoss: null,
      atTakeProfit: 7_510_000,
      atStopLoss: null,
      liquidation: null,
    }
    expect(chartLines(account([short]), 'BTC-USD', steps)).toEqual([
      { kind: 'take-profit', price: 9_679_800, label: 'Take-profit +$7.51', tag: 'TP' },
      { kind: 'entry', price: 9_708_950, label: 'Short 0.03090 BTC · 1x', tag: 'ENTRY' },
    ])
  })

  it('draws resting limit Orders, and only the shown Market’s', () => {
    const order = {
      id: 1,
      market: 'BTC-USD',
      side: 'buy',
      size: 1_032_000,
      price: 9_689_000,
      placedAt: 0,
      mid: null,
      takeProfit: null,
      stopLoss: null,
    } as const
    const eth = { ...order, id: 2, market: 'ETH-USD' } as const
    const lines = chartLines(account([], [order, eth]), 'BTC-USD', steps)
    expect(lines).toEqual([
      { kind: 'limit', price: 9_689_000, label: 'Buy limit 0.01032 BTC', tag: 'LIMIT' },
    ])
    expect(chartLines(account([long]), 'ETH-USD', steps)).toEqual([])
  })

  it('draws nothing without an account or increments', () => {
    expect(chartLines(null, 'BTC-USD', steps)).toEqual([])
    expect(chartLines(account([long]), 'BTC-USD', null)).toEqual([])
  })
})

describe('the lines’ tags and axis prices kept apart', () => {
  it('moves overlapping pills apart, and back up from the bottom edge', () => {
    expect(spread([100, 105, 300], 400)).toEqual([100, 121, 300])
    expect(spread([390, 390, 50], 390)).toEqual([369, 390, 50])
  })
})

describe('painting the lines (ADR 0012)', () => {
  /** A 2D context that records each text drawn with the alignment it was drawn under. */
  function recordingContext(textAlign: CanvasTextAlign) {
    const texts: { text: string; x: number; align: CanvasTextAlign }[] = []
    const state = { textAlign }
    const saved: (typeof state)[] = []
    const ctx = {
      ...state,
      save() {
        saved.push({ textAlign: ctx.textAlign })
      },
      restore() {
        Object.assign(ctx, saved.pop())
      },
      fillText(text: string, x: number) {
        texts.push({ text, x, align: ctx.textAlign })
      },
      measureText: (text: string) => ({ width: text.length * 6 }),
      setLineDash() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      fill() {},
      roundRect() {},
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, texts }
  }
  const layout = {
    width: 800,
    height: 400,
    plotW: 720,
    priceH: 320,
    plotH: 360,
    lo: 9_600_000,
    hi: 9_800_000,
  } as ChartLayout
  const colours = {} as LineColours

  it('draws its labels from the left whatever alignment the crosshair left on the canvas', () => {
    const lines = chartLines(account([long]), 'BTC-USD', steps)
    const plain = recordingContext('start')
    paintLines(plain.ctx, layout, lines, steps.price, colours)
    // The crosshair's time pill sets the alignment to centre and leaves it there.
    const hovered = recordingContext('center')
    paintLines(hovered.ctx, layout, lines, steps.price, colours)
    expect(hovered.texts).toEqual(plain.texts)
    expect(hovered.texts.every((t) => t.align === 'left')).toBe(true)
  })
})
