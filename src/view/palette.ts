export interface Palette {
  fg: string
  mut: string
  up: string
  down: string
  grid: string
  panel: string
  live: [string, string, string]
  number: string
}

/** Reads design D's tokens once per theme change (ADR 0015). */
export function readPalette(root: HTMLElement): Palette {
  const style = getComputedStyle(root)
  const v = (name: string) => style.getPropertyValue(name).trim()
  return {
    fg: v('--fg'),
    mut: v('--mut'),
    up: v('--up'),
    down: v('--down'),
    grid: v('--grid'),
    panel: v('--panel'),
    // The accent itself: the chart decides when it is live, so Replay's grey must not reach here.
    live: [v('--accent-1'), v('--accent-2'), v('--accent-3')],
    number: v('--type-number'),
  }
}
