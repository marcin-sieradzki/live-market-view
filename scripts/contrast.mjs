// Contrast of design D's tokens in both themes (WCAG 2.2: 4.5:1 for text, 3:1 for controls and
// graphics). Reads the tokens from src/view/styles.css, so a token change shows up here.
// Run: node scripts/contrast.mjs (exits 1 if a required pair fails).
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/view/styles.css', import.meta.url), 'utf8')

function block(selector) {
  const start = css.indexOf(selector)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  const tokens = {}
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g))
    tokens[name] = value.trim()
  return tokens
}

const shared = block(':root {\n  --live-1')
const themes = {
  dark: { ...shared, ...block(":root[data-theme='dark'] {") },
  light: { ...shared, ...block(":root[data-theme='light'] {") },
}

function parse(colour) {
  const hex = colour.match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const rgba = colour.match(/rgba?\(([^)]+)\)/)
  if (rgba) {
    const [r, g, b, a = '1'] = rgba[1].split(/[,\s/]+/).filter(Boolean)
    return [Number(r), Number(g), Number(b), Number(a)]
  }
  throw new Error(`Can't read ${colour}`)
}

/** `top` over `bottom`, both [r, g, b, a]; the result is opaque when `bottom` is. */
function over(top, bottom) {
  const a = top[3]
  return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1)
}

/** color-mix(in srgb, a p%, b). */
function mix(a, p, b) {
  return [0, 1, 2].map((i) => a[i] * p + b[i] * (1 - p)).concat(1)
}

function luminance([r, g, b]) {
  const lin = (c) => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function ratio(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (l1 + 0.05) / (l2 + 0.05)
}

/** Each check: what it is, foreground and background builders, the ratio needed (0 = report). */
const checks = [
  ['text', 'fg on tray (status bar)', (t) => [t.fg, t.tray]],
  ['text', 'fg on panel', (t) => [t.fg, t.panel]],
  ['text', 'fg on raise (book price row)', (t) => [t.fg, t.raise]],
  ['text', 'mut on tray (status bar labels)', (t) => [t.mut, t.tray]],
  ['text', 'mut on panel', (t) => [t.mut, t.panel]],
  ['text', 'mut on raise (unselected segments)', (t) => [t.mut, t.raise]],
  ['text', 'panel on fg (selected segment)', (t) => [t.panel, t.fg]],
  ['text', 'up on panel (bids, trades, legend)', (t) => [t.up, t.panel]],
  ['text', 'down on panel (asks, trades, legend)', (t) => [t.down, t.panel]],
  ['text', 'up on raise (book last price)', (t) => [t.up, t.raise]],
  ['text', 'down on raise (book last price)', (t) => [t.down, t.raise]],
  ['text', 'warn on panel (liquidation price)', (t) => [t.warn, t.panel]],
  ['text', 'warn on raise (ticket estimate liquidation price)', (t) => [t.warn, t.raise]],
  ['text', 'acc on panel (limit Order line label on the chart)', (t) => [t.acc, t.panel]],
  ['text', 'panel on acc (limit Order price on the axis)', (t) => [t.panel, t.acc]],
  ['text', 'panel on warn (liquidation price on the axis)', (t) => [t.panel, t.warn]],
  ['text', 'up on its depth bar', (t) => [t.up, over(t.upbar, t.panel)]],
  ['text', 'down on its depth bar', (t) => [t.down, over(t.downbar, t.panel)]],
  ['text', 'mut on depth bar (totals)', (t) => [t.mut, over(t.downbar, t.panel)]],
  ['text', 'up change on pill, up tint at peak', (t) => [t.up, mix(t.up, t.tint, t.raise)]],
  ['text', 'up change on pill, down tint at peak', (t) => [t.up, mix(t.down, t.tint, t.raise)]],
  ['text', 'down change on pill, down tint at peak', (t) => [t.down, mix(t.down, t.tint, t.raise)]],
  ['text', 'down change on pill, up tint at peak', (t) => [t.down, mix(t.up, t.tint, t.raise)]],
  ['text', 'fg price on pill, tint at peak', (t) => [t.fg, mix(t.down, t.tint, t.raise)]],
  ['text', 'fg size on bid flash at peak', (t) => [t.fg, mix(t.up, 0.4, over(t.upbar, t.panel))]],
  [
    'text',
    'fg size on ask flash at peak',
    (t) => [t.fg, mix(t.down, 0.4, over(t.downbar, t.panel))],
  ],
  ['text', 'panel on up (axis price label)', (t) => [t.panel, t.up]],
  ['text', 'panel on down (axis price label)', (t) => [t.panel, t.down]],
  ['graphic', 'up candle on panel', (t) => [t.up, t.panel]],
  ['graphic', 'down candle on panel', (t) => [t.down, t.panel]],
  ['graphic', 'focus ring (acc) on panel', (t) => [t.acc, t.panel]],
  ['graphic', 'focus ring (acc) on raise', (t) => [t.acc, t.raise]],
  ['graphic', 'focus ring (acc) on tray', (t) => [t.acc, t.tray]],
  ['graphic', 'selected segment (fg) on raise', (t) => [t.fg, t.raise]],
  ['graphic', 'slider fill and thumb (acc) on panel', (t) => [t.acc, t.panel]],
  ['graphic', 'slider fill (acc) on its rail (grid)', (t) => [t.acc, t.grid]],
  ['graphic', 'tab underline, live-1 on panel', (t) => [t['live-1'], t.panel]],
  ['graphic', 'tab underline, live-3 on panel', (t) => [t['live-3'], t.panel]],
  ['graphic', 'live dot (live-3) on panel', (t) => [t['live-3'], t.panel]],
  ['graphic', 'recording dot (down) on tray', (t) => [t.down, t.tray]],
  ['graphic', 'Held dot (up) on raise (Market tab)', (t) => [t.up, t.raise]],
  ['graphic', 'Held dot (down) on raise (Market tab)', (t) => [t.down, t.raise]],
  ['graphic', 'Held dot (mut, P&L flat) on raise', (t) => [t.mut, t.raise]],
  ['graphic', '1-hour line (mut) on panel (Market picker)', (t) => [t.mut, t.panel]],
  [
    'info',
    'grid on panel (decorative; also the slider rail, which the thumb marks)',
    (t) => [t.grid, t.panel],
  ],
  ['info', 'hair on panel (decorative edge)', (t) => [over(t.hair, t.panel), t.panel]],
  ['info', 'raise track on panel (labelled by its text)', (t) => [t.raise, t.panel]],
]

const NEED = { text: 4.5, graphic: 3, info: 0 }
let failed = 0
const rows = []
for (const [kind, label, pick] of checks) {
  const cells = []
  for (const name of ['dark', 'light']) {
    const t = Object.fromEntries(
      Object.entries(themes[name])
        .filter(([, v]) => /^(#|rgb)/.test(v))
        .map(([k, v]) => [k, parse(v)]),
    )
    // The last-price pill's tint at its peak.
    t.tint = parseFloat(themes[name]['tint-peak']) / 100
    const [fg, bg] = pick(t).map((c) => (c[3] < 1 ? over(c, t.panel) : c))
    const r = ratio(fg, bg)
    const ok = r >= NEED[kind]
    if (!ok) failed += 1
    cells.push(`${r.toFixed(2)}${NEED[kind] && !ok ? ' FAIL' : ''}`)
  }
  rows.push(`| ${label} | ${kind === 'info' ? '-' : NEED[kind] + ':1'} | ${cells.join(' | ')} |`)
}
console.log('| Pair | Needs | Dark | Light |\n|---|---|---|---|\n' + rows.join('\n'))
process.exit(failed ? 1 : 0)
