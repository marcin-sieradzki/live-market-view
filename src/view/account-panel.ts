import {
  MARKETS,
  type AccountView,
  type Increments,
  type MarketId,
  type OrderValue,
  type PositionValue,
} from '../session/protocol.ts'
import { trading } from './trading-bridge.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import { formatMoney } from './money.ts'

/**
 * The Paper account's live numbers (ADR 0017): the ticket column's header and the Positions tab.
 * React renders their fixed elements once; the frame loop writes the text and the `hidden` and
 * `data-sign` attributes here, only where they changed (ADR 0002).
 */

let painted: AccountView | null = null
const paintedSteps: Partial<Record<MarketId, Increments | null>> = {}
let changed = true
const roots = new Set<HTMLElement>()
const shown = new WeakMap<Element, string>()

/** Each Market's increments as the worker sent them, for the ticket's messages too. */
export function incrementsFor(market: MarketId): Increments | null {
  return trading.markets?.[market].increments ?? null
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
  const steps = incrementsFor(position.market)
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
  write(part('liquidation'), price(position.liquidation))
  write(part('tp'), price(position.takeProfit))
  write(part('sl'), price(position.stopLoss))
  const paused = part('paused')
  if (paused instanceof HTMLElement && paused.hidden !== !position.paused)
    paused.hidden = !position.paused
}

const placedFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/** How far a limit price is from the Mid price, as a signed share of it. */
function away(order: OrderValue): string {
  if (order.mid === null || order.mid === 0) return '—'
  const basis = Math.round(((order.price - order.mid) * 10_000) / order.mid)
  const text = (Math.abs(basis) / 100).toFixed(2) + '%'
  return basis > 0 ? '+' + text : basis < 0 ? '-' + text : text
}

function paintOrder(row: HTMLElement, order: OrderValue | undefined): void {
  row.hidden = !order
  if (!order) return
  setAttribute(row, 'data-order-id', String(order.id))
  const steps = incrementsFor(order.market)
  const part = (name: string) => row.querySelector(`[data-part="${name}"]`)
  const size = steps ? `${formatUnitsTo(order.size, steps.size, 5)} ${BASE[order.market]}` : '—'
  const price = steps ? formatUnits(order.price, steps.price) : '—'
  write(part('market'), order.market)
  write(part('side'), order.side === 'buy' ? 'Buy' : 'Sell')
  setAttribute(part('side'), 'data-sign', order.side === 'buy' ? 'up' : 'down')
  write(part('size'), size)
  write(part('price'), price)
  write(part('away'), away(order))
  const exit = (ticks: number | null) =>
    ticks === null || !steps ? '—' : formatUnits(ticks, steps.price)
  write(part('tp'), exit(order.takeProfit))
  write(part('sl'), exit(order.stopLoss))
  write(part('placed'), placedFormat.format(order.placedAt))
  const verb = order.side === 'buy' ? 'buy' : 'sell'
  setAttribute(
    part('cancel'),
    'aria-label',
    `Cancel the ${verb} limit Order for ${size} at ${price}`,
  )
}

/** Writes what changed since the last Frame; cheap when nothing did. */
export function paintAccount(): void {
  const account = trading.account
  for (const market of MARKETS) {
    const steps = incrementsFor(market)
    if (paintedSteps[market] !== steps) changed = true
    paintedSteps[market] = steps
  }
  if (account !== painted) changed = true
  if (!changed || !account) return
  changed = false
  painted = account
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
        case 'memory':
          field.hidden = !account.inMemory
          break
        case 'empty':
          field.hidden = account.positions.length > 0
          break
        case 'order-count':
          write(field, String(account.orders.length))
          break
        case 'orders-empty':
          field.hidden = account.orders.length > 0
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
    const rows = root.querySelectorAll<HTMLElement>('[data-order-slot]')
    rows.forEach((row, i) => paintOrder(row, account.orders[i]))
  }
}
