import { create } from 'zustand'
import type { ExitsResult, MarketId, PositionValue } from '../session/protocol.ts'
import { incrementsFor } from './account-panel.ts'
import { priceY, type ChartLayout } from './chart-painter.ts'
import {
  dragStep,
  chipUnder,
  exitProblem,
  lineUnder,
  LONG_PRESS_MS,
  proposed,
  type Chip,
  type DragInput,
  type DragScene,
  type DragState,
  type ExitKind,
  type Exits,
} from './exit-drag.ts'
import { sendPaper } from './paper-commands.ts'
import type { Palette } from './palette.ts'
import { trading } from './trading-bridge.ts'
import {
  chartLines,
  paintLines,
  readLineColours,
  type ChartLine,
  type LineColours,
} from './trading-lines.ts'

/**
 * The exit drag on the chart (ADR 0019): keeps the pure module's state (exit-drag.ts), feeds it
 * the chart's pointer events and the card's actions, and paints what it proposes with the Paper
 * account's lines. View state, never React state: only whether the edit card is open, and on
 * what, is mirrored into a store for React to render it.
 */

/** The edit card as React renders it; `seq` changes whenever it opens again, on new prices. */
export interface ExitCardView {
  market: MarketId
  kind: ExitKind
  exits: Exits
  /** Where the card's line is, in CSS px down the chart. */
  y: number
  seq: number
}

export const useExitCard = create<{ card: ExitCardView | null }>()(() => ({ card: null }))

let state: DragState = { phase: 'idle' }
/** What the chart last painted: the scene pointer events are read against. */
let shown: { layout: ChartLayout; market: MarketId } | null = null
const chips: Chip[] = []
let pointerId: number | null = null
let longPress: ReturnType<typeof setTimeout> | undefined
let seq = 0

/** The Market's open Position as the account last showed it. */
export const positionOf = (market: MarketId): PositionValue | null =>
  trading.account?.positions.find((p) => p.market === market) ?? null

function sceneNow(): DragScene | null {
  if (!shown) return null
  const { layout: l, market } = shown
  return {
    position: positionOf(market),
    scale: {
      toY: (price) => priceY(l, price),
      toPrice: (y) => l.hi - (y / l.priceH) * (l.hi - l.lo),
    },
    plotW: l.plotW,
    chips,
  }
}

function setState(next: DragState): void {
  if (next === state) return
  state = next
  if (next.phase !== 'pressed') clearTimeout(longPress)
  if (next.phase === 'idle') pointerId = null
  const open = useExitCard.getState().card
  if (next.phase !== 'card') {
    if (open) useExitCard.setState({ card: null })
    return
  }
  if (!shown) return
  // Typing in the card changes its prices without opening it again.
  if (open) return
  const { kind, exits } = next
  const price = kind === 'take-profit' ? exits.takeProfit : exits.stopLoss
  const at = price ?? positionOf(shown.market)?.entry ?? null
  const y = at === null ? 0 : priceY(shown.layout, at)
  useExitCard.setState({ card: { market: shown.market, kind, exits, y, seq: ++seq } })
}

function apply(input: DragInput): ReturnType<typeof dragStep> | null {
  const scene = sceneNow()
  if (!scene) return null
  const out = dragStep(state, input, scene)
  setState(out.state)
  return out
}

const busy = () => state.phase === 'pressed' || state.phase === 'dragging'

/**
 * One pointer event on the chart, before the chart pans with it: `claimed` when the press is an
 * exit's (the chart must not pan), `over` when a mouse is over a line or chip it could grab.
 */
export function exitPointer(
  type: 'down' | 'move' | 'up' | 'cancel',
  id: number,
  pointerType: string,
  x: number,
  y: number,
): 'claimed' | 'over' | null {
  const scene = sceneNow()
  if (!scene) return null
  const by = pointerType === 'touch' ? 'touch' : 'mouse'
  if (type === 'down') {
    // A second finger while one holds a line: the gesture is a pinch, and the line goes back.
    if (busy()) {
      if (id !== pointerId) apply({ type: 'cancel' })
      return null
    }
    const out = apply({ type, pointer: by, x, y })
    if (out?.state.phase !== 'pressed') return null
    pointerId = id
    if (!out.state.grabbed) longPress = setTimeout(() => apply({ type: 'held' }), LONG_PRESS_MS)
    return out.claimed ? 'claimed' : null
  }
  if (!busy()) {
    if (type !== 'move' || by !== 'mouse') return null
    return (chipUnder(scene, x, y, by) ?? lineUnder(scene, x, y, by, state)) ? 'over' : null
  }
  if (id !== pointerId) return null
  const out = apply(type === 'move' ? { type, x, y } : { type })
  return out?.claimed ? 'claimed' : null
}

// Esc during a drag puts the line back, wherever focus is.
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && busy()) apply({ type: 'cancel' })
})

/** The card's fields changed: the lines follow what is typed. */
export function editCard(exits: Exits): void {
  apply({ type: 'edit', exits })
}

/** Esc or Cancel on the card: the lines go back to the Position's own exits. */
export function closeCard(): void {
  apply({ type: 'close' })
}

/**
 * Save on the card: the one exit-edit command the Positions tab sends too. The card closes once
 * the worker has taken it; refused, here or there, it stays open and says why.
 */
export async function saveCard(exits: Exits): Promise<ExitsResult> {
  const market = shown?.market
  const scene = sceneNow()
  if (state.phase !== 'card' || !market || !scene?.position)
    return { set: false, reason: 'The Position is no longer open.' }
  const card: DragState = { ...state, exits }
  setState(card)
  const { command } = dragStep(card, { type: 'save' }, scene)
  if (!command) {
    const problem = exitProblem(scene.position, exits)
    return { set: false, reason: problem?.reason ?? 'These exits cannot be saved.' }
  }
  const result = await sendPaper({ do: 'exits', market, ...command })
  if (result.set && state === card) setState({ phase: 'idle' })
  return result
}

// The lines are worked out again only when the account, Market, increments or proposal change.
let linesFor: {
  account: typeof trading.account
  market: MarketId
  increment: string
  state: DragState
} | null = null
let lines: ChartLine[] = []
let coloursFor: Palette | null = null
let colours: LineColours | null = null

/** The Paper account's lines for the shown Market, with any exit being dragged or edited. */
export function paintExitLines(
  ctx: CanvasRenderingContext2D,
  layout: ChartLayout,
  market: MarketId,
  increment: string,
  palette: Palette,
): void {
  const account = trading.account
  const position = positionOf(market)
  // Another Market came on screen, or the Position closed: nothing is left to drag or edit.
  if (state.phase !== 'idle' && (shown?.market !== market || !position)) setState({ phase: 'idle' })
  shown = { layout, market }
  if (
    linesFor?.account !== account ||
    linesFor.market !== market ||
    linesFor.increment !== increment ||
    linesFor.state !== state
  ) {
    linesFor = { account, market, increment, state }
    const scene = sceneNow()
    lines = chartLines(account, market, incrementsFor(market), scene && proposed(state, scene))
  }
  if (palette !== coloursFor || !colours) {
    coloursFor = palette
    colours = readLineColours(document.documentElement, palette)
  }
  paintLines(ctx, layout, lines, increment, colours, chips)
}

let cardRoot: HTMLElement | null = null

/** Called by the edit card with its form, whose reason line and Save button are written here. */
export function attachExitCard(element: HTMLElement | null): void {
  cardRoot = element
}

/**
 * Each Frame, for an open card: why the worker would refuse its prices at the Mid price now, and
 * Save disabled while it would (ADR 0019). Written only where it differs (ADR 0002); read from
 * the elements, since React renders the card again as it is typed in.
 */
export function paintExitCard(): void {
  if (!cardRoot || state.phase !== 'card' || !shown) return
  const position = positionOf(shown.market)
  const reason = (position && exitProblem(position, state.exits)?.reason) ?? ''
  const line = cardRoot.querySelector<HTMLElement>('[data-exit-problem]')
  if (line && line.textContent !== reason) {
    line.textContent = reason
    line.hidden = reason === ''
  }
  const save = cardRoot.querySelector<HTMLButtonElement>('[data-exit-save]')
  if (save && save.disabled !== (reason !== '')) save.disabled = reason !== ''
}
