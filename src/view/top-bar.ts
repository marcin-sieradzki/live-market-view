import type { ConnectionState, Increments, MarketId, SessionStats } from '../session/protocol.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import { setText } from './set-text.ts'

/** The pill tints on each new trade price and fades over this long (design D's motion). */
const TINT_MS = 600
/** A new tint starts at most three times a second (WCAG 2.3.1, design D). */
const TINT_GAP_MS = 1000 / 3

type Field = 'last' | 'change' | 'high' | 'low' | 'volume' | 'bid' | 'ask'
const FIELDS: Field[] = ['last', 'change', 'high', 'low', 'volume', 'bid', 'ask']

let pill: HTMLElement | null = null
const labels = {} as Record<Field, HTMLElement | null>
const shown = {} as Record<Field, string>
let shownDirection = ''
let shownTint = ''
/** The last price and Market the pill tinted for, and when. */
let tintedFor = { market: '', price: NaN }
let tintAt = -Infinity

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

/** Called by the React shell with the top bar's stats, each marked `data-stat`. */
export function attachTopBarStats(element: HTMLElement | null): void {
  pill = element?.querySelector<HTMLElement>('[data-stat="pill"]') ?? null
  for (const field of FIELDS) {
    labels[field] = element?.querySelector<HTMLElement>(`[data-stat="${field}"]`) ?? null
    shown[field] = ''
  }
  shownDirection = shownTint = ''
}

function write(field: Field, text: string): void {
  const label = labels[field]
  if (!label || shown[field] === text) return
  setText(label, text)
  shown[field] = text
}

/** The change since the Session's first Trade, with an arrow so it does not rest on colour. */
function change(last: number | null, open: number | null): { text: string; direction: string } {
  if (last === null || open === null || open === 0) return { text: '', direction: 'flat' }
  const percent = ((last - open) / open) * 100
  const rounded = percent.toFixed(2)
  if (Number(rounded) === 0) return { text: '0.00%', direction: 'flat' }
  return percent > 0
    ? { text: `▲ +${rounded}%`, direction: 'up' }
    : { text: `▼ ${rounded}%`, direction: 'down' }
}

/**
 * Writes the selected Market's last price, change, Session high and low, volume and best prices
 * into the top bar, only where the text changed (ADR 0002). The pill's tint is a CSS variable.
 */
export function paintTopBar(
  market: MarketId,
  increments: Increments | null,
  lastPrice: number | null,
  stats: SessionStats,
  best: { bid: number | null; ask: number | null },
  now: number,
): void {
  const price = (ticks: number | null) =>
    ticks !== null && increments ? formatUnits(ticks, increments.price) : '—'
  write('last', price(lastPrice))
  write('high', price(stats.high))
  write('low', price(stats.low))
  write('bid', price(best.bid))
  write('ask', price(best.ask))
  const base = market.split('-')[0]!
  write(
    'volume',
    increments && stats.volume > 0
      ? `${formatUnitsTo(stats.volume, increments.size, 2)} ${base}`
      : '—',
  )
  const { text, direction } = change(lastPrice, stats.open)
  write('change', text)
  if (pill && direction !== shownDirection) {
    pill.dataset.direction = direction
    shownDirection = direction
  }

  if (lastPrice !== null && lastPrice !== tintedFor.price) {
    const sameMarket = tintedFor.market === market && !Number.isNaN(tintedFor.price)
    if (sameMarket && !reducedMotion.matches && now - tintAt >= TINT_GAP_MS) {
      tintAt = now
      if (pill) pill.dataset.tick = lastPrice > tintedFor.price ? 'up' : 'down'
    }
    tintedFor = { market, price: lastPrice }
  }
  if (tintedFor.market !== market) tintedFor = { market, price: lastPrice ?? NaN }
  const fade = Math.max(0, 1 - (now - tintAt) / TINT_MS)
  const tint = fade.toFixed(2)
  if (pill && tint !== shownTint) {
    pill.style.setProperty('--tint', tint)
    shownTint = tint
  }
}

/** True while the pill's tint is still fading, so the loop keeps painting the top bar. */
export function topBarFading(now: number): boolean {
  return now - tintAt < TINT_MS
}

/**
 * The one-line summary the P key reads (ADR 0014): last price, change since the Session began,
 * best bid and ask, and Connection state, in words a screen reader speaks well.
 */
export function describeMarket(
  market: MarketId,
  increments: Increments | null,
  lastPrice: number | null,
  stats: SessionStats,
  best: { bid: number | null; ask: number | null },
  connection: ConnectionState,
): string {
  const price = (ticks: number | null) =>
    ticks !== null && increments ? formatUnits(ticks, increments.price) : 'none yet'
  const parts = [`${market} ${price(lastPrice)}`]
  if (lastPrice !== null && stats.open !== null && stats.open !== 0) {
    const percent = (((lastPrice - stats.open) / stats.open) * 100).toFixed(2)
    const change = Number(percent)
    parts.push(
      change === 0
        ? 'unchanged this Session'
        : `${change > 0 ? 'up' : 'down'} ${percent.replace('-', '')}% this Session`,
    )
  }
  parts.push(`best bid ${price(best.bid)}`, `best ask ${price(best.ask)}`)
  parts.push(`Connection ${connection}.`)
  return parts.join(', ')
}
