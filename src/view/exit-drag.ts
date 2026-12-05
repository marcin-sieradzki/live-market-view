import { badExits, stopLossBeyond, type PositionValue } from '../session/protocol.ts'

/**
 * The exit drag (ADR 0019, testing seam 9): which Take-profit or Stop-loss line a press on the
 * chart grabs, the price a drag previews, whether the worker would take it, and when the edit
 * card opens, saves or closes. Pure: the chart feeds it pointer events and paints what it
 * proposes; nothing reaches the worker until Save.
 */
export type ExitKind = 'take-profit' | 'stop-loss'

export interface Exits {
  /** Ticks; null for none. */
  takeProfit: number | null
  stopLoss: number | null
}

/** A mouse or a pen grabs within 12 px of a line and at once; a finger within 22 px, after a long press. */
export type Pointer = 'mouse' | 'touch'

/** Half the height of a line's target: 24 px for a mouse (WCAG 2.2 2.5.8), 44 px for a finger. */
export const REACH: Record<Pointer, number> = { mouse: 12, touch: 22 }
/** A press that moves no further than this is a click, not a drag. */
export const SLOP = 4
/** How long a finger rests on a line before it grabs it. */
export const LONG_PRESS_MS = 500

/** A "+ TP" or "+ SL" chip on the entry label: its box on the plot. */
export interface Chip {
  kind: ExitKind
  x: number
  y: number
  w: number
  h: number
}

/** What the chart shows when an event arrives. */
export interface DragScene {
  /** The shown Market's Position; null when it has none. */
  position: Pick<PositionValue, 'side' | 'mid' | 'liquidation' | 'takeProfit' | 'stopLoss'> | null
  /** Between a price in ticks and its y on the plot; `toPrice` need not be whole. */
  scale: { toY(price: number): number; toPrice(y: number): number }
  /** The plot's width: the price axis right of it grabs nothing. */
  plotW: number
  chips: readonly Chip[]
}

export type DragState =
  | { phase: 'idle' }
  /** A press on a line or a chip, not yet a click or a drag. A finger holds it only after a long press. */
  | {
      phase: 'pressed'
      kind: ExitKind
      x: number
      y: number
      grabbed: boolean
      chip: boolean
      exits: Exits
    }
  | { phase: 'dragging'; kind: ExitKind; exits: Exits }
  /** The edit card is open on what was dragged or typed. */
  | { phase: 'card'; kind: ExitKind; exits: Exits }

export type DragInput =
  | { type: 'down'; pointer: Pointer; x: number; y: number }
  | { type: 'move'; x: number; y: number }
  /** The long-press time passed with the finger still down. */
  | { type: 'held' }
  | { type: 'up' }
  /** Esc during a drag, a second finger, or the browser taking the pointer away. */
  | { type: 'cancel' }
  /** The card's fields changed. */
  | { type: 'edit'; exits: Exits }
  | { type: 'save' }
  /** Esc or Cancel on the card. */
  | { type: 'close' }

export interface DragOutput {
  state: DragState
  /** The press is the exit drag's: the chart must not pan with it. */
  claimed: boolean
  /** Save: the one exit-edit command to send. */
  command?: Exits
}

const IDLE: DragState = { phase: 'idle' }

/** The exits as drawn: what the card or a drag proposes, else the Position's own. */
function shownExits(state: DragState, scene: DragScene): Exits | null {
  if (state.phase !== 'idle') return state.exits
  return scene.position
    ? { takeProfit: scene.position.takeProfit, stopLoss: scene.position.stopLoss }
    : null
}

function nearest(exits: Exits, scene: DragScene, x: number, y: number, by: Pointer) {
  if (x >= scene.plotW) return null
  let found: ExitKind | null = null
  let best = REACH[by]
  const kinds = [
    ['take-profit', exits.takeProfit],
    ['stop-loss', exits.stopLoss],
  ] as const
  for (const [kind, price] of kinds) {
    if (price === null) continue
    const away = Math.abs(scene.scale.toY(price) - y)
    if (away <= best) {
      // Equally near: the first, the Take-profit, keeps it.
      if (away < best || found === null) found = kind
      best = away
    }
  }
  return found
}

/** The Take-profit or Stop-loss line a pointer at this point would grab; the nearest wins. */
export function lineUnder(
  scene: DragScene,
  x: number,
  y: number,
  by: Pointer,
  state: DragState = IDLE,
): ExitKind | null {
  const exits = shownExits(state, scene)
  return exits ? nearest(exits, scene, x, y, by) : null
}

/** The chip at this point, its box grown to the pointer's target height. */
export function chipUnder(scene: DragScene, x: number, y: number, by: Pointer): ExitKind | null {
  for (const chip of scene.chips) {
    const reach = Math.max(REACH[by], chip.h / 2)
    const middle = chip.y + chip.h / 2
    if (x >= chip.x && x <= chip.x + chip.w && Math.abs(y - middle) <= reach) return chip.kind
  }
  return null
}

const withExit = (exits: Exits, kind: ExitKind, price: number | null): Exits =>
  kind === 'take-profit' ? { ...exits, takeProfit: price } : { ...exits, stopLoss: price }

/** A y on the plot as a price on the Market's tick. */
const snapped = (scene: DragScene, y: number) => Math.max(1, Math.round(scene.scale.toPrice(y)))

/**
 * Why the worker would refuse these exits, and for which line (ADR 0017's rules, mirrored to
 * colour the line and disable Save; the worker's own check is the one that counts).
 */
export function exitProblem(
  position: Pick<PositionValue, 'side' | 'mid' | 'liquidation'>,
  exits: Exits,
): { kind: ExitKind; reason: string } | null {
  const { side, mid, liquidation } = position
  const twice = mid === null ? null : 2n * BigInt(mid)
  const takeProfit = twice === null ? null : badExits(side, { takeProfit: exits.takeProfit }, twice)
  if (takeProfit) return { kind: 'take-profit', reason: takeProfit }
  const stopLoss =
    (twice === null ? null : badExits(side, { stopLoss: exits.stopLoss }, twice)) ??
    stopLossBeyond(side, exits.stopLoss, liquidation)
  return stopLoss ? { kind: 'stop-loss', reason: stopLoss } : null
}

/**
 * What the chart draws instead of the Position's own exits: the proposal, the line being
 * dragged, and why it could not be saved. Null when nothing is pressed, dragged or open.
 */
export function proposed(
  state: DragState,
  scene: DragScene,
): { exits: Exits; moving: ExitKind | null; problem: ReturnType<typeof exitProblem> } | null {
  if (state.phase === 'idle' || !scene.position) return null
  return {
    exits: state.exits,
    moving: state.phase === 'dragging' ? state.kind : null,
    problem: exitProblem(scene.position, state.exits),
  }
}

/** One pointer event or card action: the next state, and whether the chart may pan. */
export function dragStep(state: DragState, input: DragInput, scene: DragScene): DragOutput {
  switch (input.type) {
    case 'down': {
      if (state.phase === 'pressed' || state.phase === 'dragging') break
      const exits = shownExits(state, scene)
      if (!exits) return { state, claimed: false }
      const { pointer, x, y } = input
      const chip = chipUnder(scene, x, y, pointer)
      const kind = chip ?? nearest(exits, scene, x, y, pointer)
      if (!kind) return { state, claimed: false }
      const grabbed = pointer === 'mouse'
      return {
        state: { phase: 'pressed', kind, x, y, grabbed, chip: chip !== null, exits },
        claimed: grabbed,
      }
    }
    case 'move': {
      if (state.phase === 'dragging') {
        const exits = withExit(state.exits, state.kind, snapped(scene, input.y))
        return { state: { ...state, exits }, claimed: true }
      }
      if (state.phase !== 'pressed') break
      if (Math.hypot(input.x - state.x, input.y - state.y) <= SLOP) break
      // A finger that moves before the long press pans the chart.
      if (!state.grabbed) return { state: IDLE, claimed: false }
      const exits = withExit(state.exits, state.kind, snapped(scene, input.y))
      return { state: { phase: 'dragging', kind: state.kind, exits }, claimed: true }
    }
    case 'held':
      if (state.phase === 'pressed') return { state: { ...state, grabbed: true }, claimed: true }
      break
    case 'up':
      if (
        state.phase === 'dragging' ||
        (state.phase === 'pressed' && (state.grabbed || state.chip))
      )
        return { state: { phase: 'card', kind: state.kind, exits: state.exits }, claimed: true }
      if (state.phase === 'pressed') return { state: IDLE, claimed: false }
      break
    case 'cancel':
      if (state.phase === 'pressed' || state.phase === 'dragging')
        return { state: IDLE, claimed: false }
      break
    case 'edit':
      if (state.phase === 'card') return { state: { ...state, exits: input.exits }, claimed: false }
      break
    case 'save':
      if (state.phase !== 'card') break
      if (scene.position && exitProblem(scene.position, state.exits)) break
      return { state: IDLE, claimed: false, command: state.exits }
    case 'close':
      if (state.phase === 'card') return { state: IDLE, claimed: false }
      break
  }
  const claimed = state.phase === 'dragging' || (state.phase === 'pressed' && state.grabbed)
  return { state, claimed }
}
