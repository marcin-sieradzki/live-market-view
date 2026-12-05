import { describe, expect, it } from 'vitest'
import {
  chipUnder,
  dragStep,
  exitProblem,
  lineUnder,
  proposed,
  type DragInput,
  type DragScene,
  type DragState,
} from './exit-drag.ts'

/** One tick a pixel: 105.00 at the top, so a price's y is 10500 less its ticks. */
const scale = { toY: (price: number) => 10500 - price, toPrice: (y: number) => 10500 - y }

/** A long with its Take-profit at 104.00 (y 100) and Stop-loss at 99.00 (y 600); Mid 101.00. */
const scene: DragScene = {
  position: { side: 'long', mid: 10100, liquidation: 9500, takeProfit: 10400, stopLoss: 9900 },
  scale,
  plotW: 800,
  chips: [],
}
const idle: DragState = { phase: 'idle' }

/** Runs pointer events through the module, as the chart does; the last output. */
function run(inputs: DragInput[], on: DragScene = scene, from: DragState = idle) {
  let out = { state: from, claimed: false } as ReturnType<typeof dragStep>
  for (const input of inputs) out = dragStep(out.state, input, on)
  return out
}
const down = (y: number, pointer: 'mouse' | 'touch' = 'mouse', x = 300): DragInput => ({
  type: 'down',
  pointer,
  x,
  y,
})
const move = (y: number, x = 300): DragInput => ({ type: 'move', x, y })

describe('the exit drag (seam 9, ADR 0019)', () => {
  it('gives a mouse 12 px either side of a line: a 24 px target', () => {
    expect(lineUnder(scene, 300, 100, 'mouse')).toBe('take-profit')
    expect(lineUnder(scene, 300, 112, 'mouse')).toBe('take-profit')
    expect(lineUnder(scene, 300, 88, 'mouse')).toBe('take-profit')
    expect(lineUnder(scene, 300, 113, 'mouse')).toBeNull()
    expect(lineUnder(scene, 300, 588, 'mouse')).toBe('stop-loss')
  })

  it('gives a finger 22 px either side: a 44 px target', () => {
    expect(lineUnder(scene, 300, 122, 'touch')).toBe('take-profit')
    expect(lineUnder(scene, 300, 123, 'touch')).toBeNull()
  })

  it('grabs the nearest line when two are close', () => {
    const close: DragScene = {
      ...scene,
      position: { ...scene.position!, takeProfit: 10110, stopLoss: 10095 },
    }
    // Take-profit at y 390, Stop-loss at y 405.
    expect(lineUnder(close, 300, 396, 'mouse')).toBe('take-profit')
    expect(lineUnder(close, 300, 399, 'mouse')).toBe('stop-loss')
  })

  it('leaves the price axis, an unset exit and a chart without a Position alone', () => {
    expect(lineUnder(scene, 801, 100, 'mouse')).toBeNull()
    const noStop = { ...scene, position: { ...scene.position!, stopLoss: null } }
    expect(lineUnder(noStop, 300, 600, 'mouse')).toBeNull()
    expect(lineUnder({ ...scene, position: null }, 300, 100, 'mouse')).toBeNull()
  })

  it('does not claim a press anywhere else, so the chart pans', () => {
    const out = run([down(300)])
    expect(out).toEqual({ state: idle, claimed: false })
    // The entry and liquidation lines are not in the scene: only exits can be grabbed.
    expect(run([down(1000)]).claimed).toBe(false)
  })

  it('claims a mouse press on a line, and previews the price under the pointer on a drag', () => {
    const pressed = run([down(598)])
    expect(pressed.claimed).toBe(true)
    expect(proposed(pressed.state, scene)).toEqual({
      exits: { takeProfit: 10400, stopLoss: 9900 },
      moving: null,
      problem: null,
    })
    const dragged = run([down(598), move(550)])
    expect(dragged.claimed).toBe(true)
    expect(proposed(dragged.state, scene)).toEqual({
      exits: { takeProfit: 10400, stopLoss: 9950 },
      moving: 'stop-loss',
      problem: null,
    })
    expect(dragged.command).toBeUndefined()
  })

  it('snaps the preview to the Market’s tick', () => {
    const fine: DragScene = {
      ...scene,
      scale: { toY: (p) => (10500 - p) * 4, toPrice: (y) => 10500 - y / 4 },
    }
    // The Stop-loss is at y 2400; y 2201 is 99.4975: 99.50 to the tick.
    const out = run([down(2400), move(2201)], fine)
    expect(proposed(out.state, fine)?.exits.stopLoss).toBe(9950)
  })

  it('opens the card on release with the dragged price, sending nothing', () => {
    const out = run([down(598), move(550), { type: 'up' }])
    expect(out.state).toEqual({
      phase: 'card',
      kind: 'stop-loss',
      exits: { takeProfit: 10400, stopLoss: 9950 },
    })
    expect(out.command).toBeUndefined()
  })

  it('opens the card on a click that does not move, with the line where it was', () => {
    const out = run([down(101), move(102), { type: 'up' }])
    expect(out.state).toEqual({
      phase: 'card',
      kind: 'take-profit',
      exits: { takeProfit: 10400, stopLoss: 9900 },
    })
  })

  it('sends one command with both exits on Save, and closes', () => {
    const out = run([down(598), move(550), { type: 'up' }, { type: 'save' }])
    expect(out.state).toEqual(idle)
    expect(out.command).toEqual({ takeProfit: 10400, stopLoss: 9950 })
  })

  it('follows what is typed in the card, and Remove both saves no exits', () => {
    const card = run([down(100), { type: 'up' }])
    const typed = dragStep(
      card.state,
      { type: 'edit', exits: { takeProfit: 10450, stopLoss: null } },
      scene,
    )
    expect(proposed(typed.state, scene)?.exits).toEqual({ takeProfit: 10450, stopLoss: null })
    const cleared = dragStep(
      typed.state,
      { type: 'edit', exits: { takeProfit: null, stopLoss: null } },
      scene,
    )
    expect(dragStep(cleared.state, { type: 'save' }, scene).command).toEqual({
      takeProfit: null,
      stopLoss: null,
    })
  })

  it('puts the line back on Esc, during the drag or from the card', () => {
    const dragging = run([down(598), move(550), { type: 'cancel' }])
    expect(dragging).toEqual({ state: idle, claimed: false })
    expect(proposed(dragging.state, scene)).toBeNull()
    const card = run([down(598), move(550), { type: 'up' }, { type: 'close' }])
    expect(card.state).toEqual(idle)
    expect(card.command).toBeUndefined()
  })

  it('turns a Stop-loss at or past the liquidation price amber, and will not save it', () => {
    const out = run([down(600), move(1000)])
    expect(proposed(out.state, scene)).toEqual({
      exits: { takeProfit: 10400, stopLoss: 9500 },
      moving: 'stop-loss',
      problem: {
        kind: 'stop-loss',
        reason: "A long's Stop-loss must be above its liquidation price.",
      },
    })
    const saved = run([down(600), move(1000), { type: 'up' }, { type: 'save' }])
    expect(saved.command).toBeUndefined()
    expect(saved.state.phase).toBe('card')
  })

  it('turns an exit on the wrong side of the Mid price amber', () => {
    const takeProfit = run([down(100), move(420)])
    expect(proposed(takeProfit.state, scene)?.problem).toEqual({
      kind: 'take-profit',
      reason: "A long's Take-profit must be above the Mid price.",
    })
    const stopLoss = run([down(600), move(400)])
    expect(proposed(stopLoss.state, scene)?.problem).toEqual({
      kind: 'stop-loss',
      reason: "A long's Stop-loss must be below the Mid price.",
    })
    const short = { side: 'short', mid: 10100, liquidation: 10700 } as const
    expect(exitProblem(short, { takeProfit: 10200, stopLoss: null })?.reason).toBe(
      "A short's Take-profit must be below the Mid price.",
    )
    expect(exitProblem(short, { takeProfit: 10000, stopLoss: 10700 })?.reason).toBe(
      "A short's Stop-loss must be below its liquidation price.",
    )
    expect(exitProblem(short, { takeProfit: 10000, stopLoss: 10600 })).toBeNull()
  })

  it('lets a finger pan: a touch on a line is not claimed until a long press', () => {
    const touched = run([down(600, 'touch')])
    expect(touched.claimed).toBe(false)
    // The finger moves before the long press: the chart pans, and nothing is grabbed.
    const panned = run([down(600, 'touch'), move(600, 340)])
    expect(panned).toEqual({ state: idle, claimed: false })
    // A tap opens nothing either.
    expect(run([down(600, 'touch'), { type: 'up' }])).toEqual({ state: idle, claimed: false })
  })

  it('grabs the line on a long press: release opens the card, a drag previews first', () => {
    const held = run([down(600, 'touch'), { type: 'held' }])
    expect(held.claimed).toBe(true)
    expect(run([down(600, 'touch'), { type: 'held' }, { type: 'up' }]).state).toEqual({
      phase: 'card',
      kind: 'stop-loss',
      exits: { takeProfit: 10400, stopLoss: 9900 },
    })
    const dragged = run([down(600, 'touch'), { type: 'held' }, move(560), { type: 'up' }])
    expect(dragged.state).toMatchObject({ phase: 'card', exits: { stopLoss: 9940 } })
    // A long press that never touched a line does nothing.
    expect(run([down(300, 'touch'), { type: 'held' }])).toEqual({ state: idle, claimed: false })
  })

  it('drags a line again from the card, keeping what the card proposed', () => {
    const card = run([down(598), move(550), { type: 'up' }])
    // The Stop-loss is drawn at its proposed 99.50 (y 550) now; the Take-profit is dragged next.
    const again = run([down(100), move(80), { type: 'up' }], scene, card.state)
    expect(again.state).toEqual({
      phase: 'card',
      kind: 'take-profit',
      exits: { takeProfit: 10420, stopLoss: 9950 },
    })
    // A press off the lines leaves the card open and pans.
    expect(run([down(300)], scene, card.state)).toEqual({ state: card.state, claimed: false })
  })

  describe('the + TP and + SL chips of a Position without that exit', () => {
    /** No Stop-loss yet: its chip sits by the entry label, 17 px tall around y 400.5. */
    const chipped: DragScene = {
      ...scene,
      position: { ...scene.position!, stopLoss: null },
      chips: [{ kind: 'stop-loss', x: 150, y: 392, w: 40, h: 17 }],
    }

    it('gives a chip a 24 px tall target for a mouse and 44 px for a finger', () => {
      expect(chipUnder(chipped, 160, 389, 'mouse')).toBe('stop-loss')
      expect(chipUnder(chipped, 160, 388, 'mouse')).toBeNull()
      expect(chipUnder(chipped, 160, 379, 'touch')).toBe('stop-loss')
      expect(chipUnder(chipped, 191, 400, 'mouse')).toBeNull()
    })

    it('opens the card with the exit still empty on a click or a tap', () => {
      const card = {
        phase: 'card',
        kind: 'stop-loss',
        exits: { takeProfit: 10400, stopLoss: null },
      }
      expect(run([down(400, 'mouse', 160), { type: 'up' }], chipped).state).toEqual(card)
      expect(run([down(400, 'touch', 160), { type: 'up' }], chipped).state).toEqual(card)
    })

    it('pulls a new exit out of the chip to the price where it is dropped', () => {
      const out = run([down(400, 'mouse', 160), move(600, 200), { type: 'up' }], chipped)
      expect(out.state).toEqual({
        phase: 'card',
        kind: 'stop-loss',
        exits: { takeProfit: 10400, stopLoss: 9900 },
      })
    })
  })
})
