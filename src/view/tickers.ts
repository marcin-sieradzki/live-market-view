import { MARKETS, type FrameUpdate, type MarketId, type TickerView } from '../session/protocol.ts'
import { formatUnits } from './format.ts'
import { formatMoney } from './money.ts'
import { trading } from './trading-bridge.ts'

/**
 * Every Market's ticker figures as the worker last sent them, at most 4 times a second (ADR 0018):
 * the tabs' price and 24h change, and the Market picker's rows. The frame loop writes them into
 * the DOM; nothing here goes through React state (ADR 0002).
 */
export const tickers: Partial<Record<MarketId, TickerView>> = {}
/** The Markets whose Book and Trades stream live. */
export let streamed: MarketId[] = []

let changed = true
const shown = new WeakMap<Element, string>()
const holders = new Set<HTMLElement>()
let streamedLabel: HTMLElement | null = null
let heldFor: typeof trading.account = null

/** A ticker's price, as the exchange states it, or a dash before the first figures. */
export function tickerPrice(ticker: TickerView | undefined): string {
  return ticker?.increments ? formatUnits(ticker.price, ticker.increments.price) : '—'
}

/** A ticker's Mid price, halfway between its best bid and ask, or a dash before the first figures. */
export function tickerMid(ticker: TickerView | undefined): string {
  if (!ticker?.increments || !ticker.bid || !ticker.ask) return '—'
  return formatUnits(Math.round((ticker.bid + ticker.ask) / 2), ticker.increments.price)
}

/** The 24h change with an arrow, so it does not rest on colour, and its direction. */
export function tickerChange(ticker: TickerView | undefined): { text: string; direction: string } {
  if (!ticker) return { text: '', direction: 'flat' }
  const text = formatUnits(Math.abs(ticker.change), '0.01') + '%'
  if (ticker.change === 0) return { text, direction: 'flat' }
  return ticker.change > 0
    ? { text: `▲ +${text}`, direction: 'up' }
    : { text: `▼ -${text}`, direction: 'down' }
}

/** 24h volume in USD, to rank Markets by: base volume times price, both in their units. */
export function volumeUsd(ticker: TickerView | undefined): number {
  if (!ticker?.increments) return 0
  return (
    Number(ticker.increments.size) * ticker.volume * Number(ticker.increments.price) * ticker.price
  )
}

function write(element: Element | null, text: string): void {
  if (!element || shown.get(element) === text) return
  element.textContent = text
  shown.set(element, text)
}

/**
 * Called by each Market tab and picker row as React renders it, marked `data-ticker` with its
 * Market: its `data-ticker-part` price, change and volume are written from now on.
 */
export function attachTicker(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return undefined
  holders.add(element)
  changed = true
  return () => holders.delete(element)
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** 24h volume in USD, short: "$244.1M". */
export function volumeText(ticker: TickerView | undefined): string {
  return ticker?.increments ? '$' + compact.format(volumeUsd(ticker)) : '—'
}

/** The status bar's count of Markets streaming their Book and Trades. */
export function attachStreamedText(element: HTMLElement | null): void {
  streamedLabel = element
  if (element) write(element, `Book and Trades for ${streamed.length} of ${MARKETS.length} Markets`)
}

/** Keeps what a Frame update carried of the tickers and the streamed Markets. */
export function applyTickers(update: FrameUpdate): void {
  if (update.tickers) Object.assign(tickers, update.tickers)
  if (update.streamed) {
    streamed = update.streamed
    attachStreamedText(streamedLabel)
  }
  if (update.tickers || update.streamed) changed = true
}

/** Writes each tab's and picker row's figures, only where the text changed (ADR 0002). */
export function paintTickers(): void {
  if (trading.account !== heldFor) {
    heldFor = trading.account
    changed = true
  }
  if (!changed) return
  changed = false
  for (const holder of holders) {
    const ticker = tickers[holder.dataset.ticker as MarketId]
    const part = (name: string) => holder.querySelector<HTMLElement>(`[data-ticker-part="${name}"]`)
    write(part('price'), tickerPrice(ticker))
    write(part('volume'), volumeText(ticker))
    write(part('mid'), tickerMid(ticker))
    const { text, direction } = tickerChange(ticker)
    const change = part('change')
    write(change, text)
    if (change && change.dataset.direction !== direction) change.dataset.direction = direction
    paintHeld(holder.dataset.ticker as MarketId, part('held'), part('holding'))
  }
}

/** A Held Market's dot, in its P&L colour, and the picker's "Held" status (ADR 0018). */
function paintHeld(market: MarketId, dot: HTMLElement | null, status: HTMLElement | null): void {
  const position = heldFor?.positions.find((p) => p.market === market)
  const orders = heldFor?.orders.filter((o) => o.market === market).length ?? 0
  const held = position !== undefined || orders > 0
  const pnl = position?.unrealised ?? 0
  const sign = Math.round(pnl / 10_000) === 0 ? 'flat' : pnl > 0 ? 'up' : 'down'
  if (dot) {
    if (dot.hidden === held) dot.hidden = !held
    if (dot.dataset.sign !== sign) dot.dataset.sign = sign
  }
  let text = ''
  if (position) text = ` · Held · P&L ${formatMoney(pnl, true)}`
  else if (held) text = ` · Held · ${orders} ${orders === 1 ? 'Order' : 'Orders'}`
  write(status, text)
}
