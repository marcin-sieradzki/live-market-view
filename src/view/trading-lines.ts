import type { AccountView, Increments, MarketId } from '../session/protocol.ts'
import { priceY, type ChartLayout } from './chart-painter.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import { formatMoney } from './money.ts'
import type { Palette } from './palette.ts'

export type LineKind = 'liquidation' | 'stop-loss' | 'take-profit' | 'entry' | 'limit'

/** One of the Paper account's prices on the chart (ADR 0017). */
export interface ChartLine {
  kind: LineKind
  /** Ticks. */
  price: number
  /** The pill at the line's left end. */
  label: string
  /** The short tag at its right end. */
  tag: string
}

const BASE: Record<MarketId, string> = { 'BTC-USD': 'BTC', 'ETH-USD': 'ETH' }

/** An increment ("0.01") as its digits and its decimal places. */
function step(increment: string): { digits: bigint; places: number } {
  const dot = increment.indexOf('.')
  return {
    digits: BigInt(increment.replace('.', '')),
    places: dot === -1 ? 0 : increment.length - dot - 1,
  }
}

/** Money (millionths of a dollar) for `ticks` of price on `units` of size, exact in integers. */
function moneyFor(ticks: number, units: number, steps: Increments): number {
  const price = step(steps.price)
  const size = step(steps.size)
  const product = BigInt(ticks) * BigInt(units) * price.digits * size.digits
  const shift = 6 - price.places - size.places
  return Number(shift >= 0 ? product * 10n ** BigInt(shift) : product / 10n ** BigInt(-shift))
}

/**
 * The lines the shown Market gets, painted bottom-most first: liquidation, Stop-loss,
 * Take-profit and entry for its Position, then its resting limit Orders. A Take-profit or
 * Stop-loss says what the Position would make there, against its entry.
 */
export function chartLines(
  account: AccountView | null,
  market: MarketId,
  steps: Increments | null,
): ChartLine[] {
  if (!account || !steps) return []
  const lines: ChartLine[] = []
  const size = (units: number) => `${formatUnitsTo(units, steps.size, 5)} ${BASE[market]}`
  const position = account.positions.find((p) => p.market === market)
  if (position) {
    const { side, entry } = position
    const made = (price: number) =>
      formatMoney(
        moneyFor(side === 'long' ? price - entry : entry - price, position.size, steps),
        true,
      )
    if (position.liquidation !== null) {
      lines.push({
        kind: 'liquidation',
        price: position.liquidation,
        label: 'Liquidation',
        tag: 'LIQ',
      })
    }
    if (position.stopLoss !== null) {
      const price = position.stopLoss
      lines.push({ kind: 'stop-loss', price, label: `Stop-loss ${made(price)}`, tag: 'SL' })
    }
    if (position.takeProfit !== null) {
      const price = position.takeProfit
      lines.push({ kind: 'take-profit', price, label: `Take-profit ${made(price)}`, tag: 'TP' })
    }
    const sideText = side === 'long' ? 'Long' : 'Short'
    lines.push({
      kind: 'entry',
      price: entry,
      label: `${sideText} ${size(position.size)} · ${position.leverage}x`,
      tag: 'ENTRY',
    })
  }
  for (const order of account.orders) {
    if (order.market !== market) continue
    const sideText = order.side === 'buy' ? 'Buy' : 'Sell'
    lines.push({
      kind: 'limit',
      price: order.price,
      label: `${sideText} limit ${size(order.size)}`,
      tag: 'LIMIT',
    })
  }
  return lines
}

/** Design D's colours for the lines, read once per theme with the chart's palette. */
export interface LineColours {
  fg: string
  up: string
  down: string
  warn: string
  acc: string
  panel: string
  number: string
}

export function readLineColours(root: HTMLElement, palette: Palette): LineColours {
  const style = getComputedStyle(root)
  return {
    fg: palette.fg,
    up: palette.up,
    down: palette.down,
    warn: style.getPropertyValue('--warn').trim(),
    acc: style.getPropertyValue('--acc').trim(),
    panel: palette.panel,
    number: palette.number,
  }
}

const COLOUR: Record<LineKind, keyof LineColours> = {
  liquidation: 'warn',
  'stop-loss': 'down',
  'take-profit': 'up',
  entry: 'fg',
  limit: 'acc',
}

function pill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  colour: string,
  colours: LineColours,
  align: 'left' | 'right',
): void {
  const w = ctx.measureText(text).width + 12
  const left = align === 'left' ? x : x - w
  ctx.fillStyle = colours.panel
  ctx.strokeStyle = colour
  ctx.beginPath()
  ctx.roundRect(left + 0.5, Math.round(y) - 8.5, w, 17, 5)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = colour
  ctx.fillText(text, left + 6.5, y + 0.5)
}

/**
 * The lines on the chart's top canvas (ADR 0012), so they follow pan and zoom: dashed across
 * the plot with a label at the left, a tag at the right and the price on the axis. A price off
 * the plot keeps its axis label at that edge, with an arrow toward it.
 */
export function paintLines(
  ctx: CanvasRenderingContext2D,
  l: ChartLayout,
  lines: readonly ChartLine[],
  increment: string,
  colours: LineColours,
): void {
  if (lines.length === 0) return
  ctx.save()
  ctx.lineWidth = 1
  // Set every time: the crosshair painted last Frame may have left another alignment behind.
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = `500 11px ${colours.number}`
  // Tags and axis prices are spread so none covers another; the lines stay at their prices.
  const at = lines.map((line) => priceY(l, line.price))
  const placed = spread(
    at.map((y) => Math.min(Math.max(y, 10), l.priceH - 10)),
    l.priceH - 10,
  )
  lines.forEach((line, i) => {
    const colour = colours[COLOUR[line.kind]]
    const above = at[i]! < 0
    const off = above || at[i]! > l.priceH
    const y = placed[i]!
    if (off) {
      pill(ctx, `${line.tag} ${above ? '↑' : '↓'}`, l.plotW - 4, y, colour, colours, 'right')
    } else {
      const ly = Math.round(at[i]!) + 0.5
      ctx.strokeStyle = colour
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      ctx.moveTo(0, ly)
      ctx.lineTo(l.plotW, ly)
      ctx.stroke()
      ctx.setLineDash([])
      pill(ctx, line.label, 8, ly, colour, colours, 'left')
      pill(ctx, line.tag, l.plotW - 4, y, colour, colours, 'right')
    }
    // The price on the axis, filled like the live price's pill.
    ctx.fillStyle = colour
    ctx.beginPath()
    ctx.roundRect(l.plotW + 4, y - 10, l.width - l.plotW - 8, 20, 6)
    ctx.fill()
    ctx.fillStyle = colours.panel
    ctx.font = `600 11px ${colours.number}`
    ctx.fillText(formatUnits(line.price, increment), l.plotW + 10, y + 0.5)
    ctx.font = `500 11px ${colours.number}`
  })
  ctx.restore()
}

/** Heights of 20 px pills, moved apart as little as needed so none overlaps, no lower than `bottom`. */
export function spread(ys: readonly number[], bottom: number): number[] {
  const GAP = 21
  const order = ys.map((_, i) => i).sort((a, b) => ys[a]! - ys[b]!)
  const out = [...ys]
  let last = -Infinity
  for (const i of order) {
    out[i] = Math.max(ys[i]!, last + GAP)
    last = out[i]!
  }
  // Pushed past the bottom: move back up from there.
  let limit = bottom
  for (const i of [...order].reverse()) {
    if (out[i]! <= limit) break
    out[i] = limit
    limit -= GAP
  }
  return out
}
