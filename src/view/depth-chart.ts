import {
  DEPTH_LEVELS,
  MARKETS,
  type Depth,
  type Increments,
  type MarketId,
} from '../session/protocol.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import type { Palette } from './palette.ts'
import { setText } from './set-text.ts'

const depths = {} as Record<MarketId, Depth>
for (const market of MARKETS) depths[market] = { bids: [], asks: [] }

let canvas: HTMLCanvasElement | null = null
let leadLabel: HTMLElement | null = null
let restLabel: HTMLElement | null = null
let size = { width: 0, height: 0, dpr: 1 }
/** What the canvas was last painted from; any difference means a repaint. */
let painted: { depth: Depth | null; palette: Palette | null; increments: Increments | null } = {
  depth: null,
  palette: null,
  increments: null,
}
let shownLead = ''
let shownRest = ''

const resize = new ResizeObserver(([entry]) => {
  if (!entry || !canvas) return
  const dpr = window.devicePixelRatio || 1
  const { width, height } = entry.contentRect
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  size = { width, height, dpr }
  painted = { depth: null, palette: null, increments: null }
})

/** Called by the React shell with the depth chart's canvas. */
export function attachDepthCanvas(element: HTMLCanvasElement | null): void {
  if (canvas) resize.unobserve(canvas)
  canvas = element
  painted = { depth: null, palette: null, increments: null }
  if (element) resize.observe(element)
}

/** Called by the React shell with the summary line's two spans. */
export function attachDepthSummary(element: HTMLElement | null): void {
  leadLabel = element?.querySelector<HTMLElement>('[data-depth="lead"]') ?? null
  restLabel = element?.querySelector<HTMLElement>('[data-depth="rest"]') ?? null
  shownLead = shownRest = ''
}

/** Keeps the depth a Frame update sent for one Market. */
export function applyDepth(market: MarketId, depth: Depth): void {
  depths[market] = depth
}

const total = (side: number[]) => (side.length > 0 ? side[side.length - 1]! : 0)

/** The one-line summary: which side holds more of the nearest Levels, and by how much. */
export function depthSummary(bids: number, asks: number): { lead: string; rest: string } {
  const rest = ` in the nearest ${DEPTH_LEVELS} Levels each side`
  if (bids === 0 && asks === 0) return { lead: 'No Levels yet', rest: '' }
  if (asks === 0) return { lead: 'Only bids', rest }
  if (bids === 0) return { lead: 'Only asks', rest }
  return bids >= asks
    ? { lead: `Bids ${(bids / asks).toFixed(1)}× asks`, rest }
    : { lead: `Asks ${(asks / bids).toFixed(1)}× bids`, rest }
}

function drawSide(
  g: CanvasRenderingContext2D,
  side: number[],
  x: (price: number) => number,
  y: (size: number) => number,
  floor: number,
  edge: number,
  color: string,
): void {
  if (side.length === 0) return
  g.beginPath()
  g.moveTo(x(side[0]!), floor)
  for (let i = 0; i < side.length; i += 2) {
    const level = y(side[i + 1]!)
    g.lineTo(x(side[i]!), level)
    const next = i + 2 < side.length ? x(side[i + 2]!) : edge
    g.lineTo(next, level)
  }
  g.strokeStyle = color
  g.lineWidth = 1.5
  g.stroke()
  g.lineTo(edge, floor)
  g.closePath()
  g.globalAlpha = 0.16
  g.fillStyle = color
  g.fill()
  g.globalAlpha = 1
}

/**
 * Paints one Market's cumulative depth chart, bids left and asks right of the mid price, with
 * prices to scale; only when its data, size, theme or Market changed (ADR 0012's rule for the base
 * canvas). Also writes the summary line.
 */
export function paintDepth(
  market: MarketId,
  increments: Increments | null,
  palette: Palette,
): void {
  const depth = depths[market]
  const summary = depthSummary(total(depth.bids), total(depth.asks))
  if (leadLabel && summary.lead !== shownLead) {
    setText(leadLabel, (shownLead = summary.lead))
  }
  if (restLabel && summary.rest !== shownRest) {
    setText(restLabel, (shownRest = summary.rest))
  }
  if (!canvas || !increments || size.width === 0) return
  if (painted.depth === depth && painted.palette === palette && painted.increments === increments) {
    return
  }
  painted = { depth, palette, increments }
  const g = canvas.getContext('2d')
  if (!g) return
  const { width: W, height: H, dpr } = size
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, W, H)
  const { bids, asks } = depth
  if (bids.length === 0 || asks.length === 0) return

  const bestBid = bids[0]!
  const bestAsk = asks[0]!
  const mid = (bestBid + bestAsk) / 2
  const reach = Math.max(mid - bids[bids.length - 2]!, asks[asks.length - 2]! - mid, 1)
  const top = 18
  const floor = H - 24
  const deepest = Math.max(total(bids), total(asks))
  const most = deepest * 1.08
  const x = (price: number) => W / 2 + ((price - mid) / reach) * (W / 2)
  const y = (cumulative: number) => floor - (cumulative / most) * (floor - top)

  g.strokeStyle = palette.grid
  g.lineWidth = 1
  g.setLineDash([1, 5])
  g.beginPath()
  for (let i = 1; i <= 3; i += 1) {
    const yy = Math.round(y((most * i) / 4)) + 0.5
    g.moveTo(0, yy)
    g.lineTo(W, yy)
  }
  g.stroke()
  g.setLineDash([])

  drawSide(g, bids, x, y, floor, 0, palette.up)
  drawSide(g, asks, x, y, floor, W, palette.down)

  g.fillStyle = palette.grid
  g.fillRect(0, floor, W, 1)
  g.font = `11px ${palette.number}`
  g.textBaseline = 'middle'
  g.fillStyle = palette.mut
  g.textAlign = 'left'
  g.fillText(formatUnits(Math.round(mid - reach), increments.price), 10, H - 11)
  const base = market.split('-')[0]
  g.fillText(`${formatUnitsTo(deepest, increments.size, 2)} ${base}`, 10, 9)
  g.textAlign = 'right'
  g.fillText(formatUnits(Math.round(mid + reach), increments.price), W - 10, H - 11)
  g.fillStyle = palette.fg
  g.textAlign = 'center'
  g.fillText(formatUnits(Math.round(mid), increments.price), W / 2, H - 11)
}
