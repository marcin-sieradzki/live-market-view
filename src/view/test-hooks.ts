import { useSyncExternalStore } from 'react'

/** The panels that each sit in their own error boundary (ADR 0007). */
export type Panel = 'top' | 'chart' | 'side' | 'ticket' | 'positions' | 'stress' | 'status'

const broken = new Set<Panel>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** For Playwright (`window.__lmv.breakPanel`): the panel throws on its next render. */
export function breakPanel(panel: Panel): void {
  broken.add(panel)
  for (const listener of listeners) listener()
}

/** Lets a broken panel render again, when the person asks it to try again. */
export function mendPanel(panel: Panel): void {
  broken.delete(panel)
}

/** Renders nothing, or throws inside its panel once `breakPanel` named it. */
export function CrashProbe({ panel }: { panel: Panel }) {
  const isBroken = useSyncExternalStore(subscribe, () => broken.has(panel))
  if (isBroken) throw new Error(`The ${panel} panel was broken on purpose by a test.`)
  return null
}
