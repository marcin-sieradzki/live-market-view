import {
  MARKETS,
  type AccountValue,
  type Increments,
  type MarketId,
  type PositionValue,
} from '../session/protocol.ts'
import { formatMoney, formatUnits, formatUnitsTo } from './format.ts'

/**
 * The Paper account's live numbers (ADR 0017): the ticket column's header and the Positions tab.
 * React renders their fixed elements once; the frame loop writes the text and the `hidden` and
 * `data-sign` attributes here, only where they changed (ADR 0002).
 */

let account: AccountValue | null = null
let changed = true
const increments: Partial<Record<MarketId, Increments>> = {}
const roots = new Set<HTMLElement>()
const shown = new WeakMap<Element, string>()

/** Each Market's increments as the worker sent them, for the ticket's messages too. */
export function incrementsFor(market: MarketId): Increments | null {
  return increments[market] ?? null
}

export function setAccountIncrements(market: MarketId, next: Increments): void {
  increments[market] = next
  changed = true
}

export function applyAccount(next: AccountValue): void {
  account = next
  changed = true
}

/** Called by the React shell with an element holding `data-account` fields or Position rows. */
export function attachAccount(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return undefined
  roots.add(element)
  changed = true
  return () => roots.delete(element)
}

function write(element: Element | null, text: string): void {
  if (!element || shown.get(element) === text) return
  element.textContent = text
  shown.set(element, text)
}

function setAttribute(element: Element | null, name: string, value: string): void {
  if (element && element.getAttribute(name) !== value) element.setAttribute(name, value)
}

function sign(money: number): string {
  if (Math.round(money / 10_000) === 0) return 'flat'
  return money > 0 ? 'up' : 'down'
}

const BASE: Record<MarketId, string> = { 'BTC-USD': 'BTC', 'ETH-USD': 'ETH' }

function paintPosition(row: HTMLElement, position: PositionValue | undefined): void {
  row.hidden = !position
  if (!position) return
  const steps = increments[position.market]
  const part = (name: string) => row.querySelector(`[data-part="${name}"]`)
  const price = (ticks: number | null) =>
    ticks === null || !steps ? '—' : formatUnits(ticks, steps.price)
  write(part('side'), position.side === 'long' ? 'Long' : 'Short')
  setAttribute(part('side'), 'data-sign', position.side === 'long' ? 'up' : 'down')
  write(part('leverage'), `${position.leverage}x`)
  write(
    part('size'),
    steps ? `${formatUnitsTo(position.size, steps.size, 5)} ${BASE[position.market]}` : '—',
  )
  write(part('entry'), price(position.entry))
  write(part('mid'), price(position.mid))
  write(part('pnl'), formatMoney(position.unrealised, true))
  setAttribute(part('pnl'), 'data-sign', sign(position.unrealised))
  write(part('margin'), formatMoney(position.margin))
}

/** Writes what changed since the last Frame; cheap when nothing did. */
export function paintAccount(): void {
  if (!changed || !account) return
  changed = false
  for (const root of roots) {
    for (const field of root.querySelectorAll<HTMLElement>('[data-account]')) {
      switch (field.dataset.account) {
        case 'equity':
          write(field, formatMoney(account.equity))
          break
        case 'balance':
          write(field, formatMoney(account.balance))
          break
        case 'unrealised':
          write(field, formatMoney(account.unrealised, true))
          setAttribute(field, 'data-sign', sign(account.unrealised))
          break
        case 'count':
          write(field, String(account.positions.length))
          break
        case 'empty':
          field.hidden = account.positions.length > 0
          break
      }
    }
    for (const market of MARKETS) {
      const row = root.querySelector<HTMLElement>(`[data-position="${market}"]`)
      if (row)
        paintPosition(
          row,
          account.positions.find((p) => p.market === market),
        )
    }
  }
}
