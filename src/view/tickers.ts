import { MARKETS, type FrameUpdate, type MarketId, type TickerView } from '../session/protocol.ts'
import { formatUnits } from './format.ts'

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

/** A ticker's price, as the exchange states it, or a dash before the first figures. */
export function tickerPrice(ticker: TickerView | undefined): string {
  return ticker?.increments ? formatUnits(ticker.price, ticker.increments.price) : '—'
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
  if (!changed) return
  changed = false
  for (const holder of holders) {
    const ticker = tickers[holder.dataset.ticker as MarketId]
    const part = (name: string) => holder.querySelector<HTMLElement>(`[data-ticker-part="${name}"]`)
    write(part('price'), tickerPrice(ticker))
    write(part('volume'), volumeText(ticker))
    const { text, direction } = tickerChange(ticker)
    const change = part('change')
    write(change, text)
    if (change && change.dataset.direction !== direction) change.dataset.direction = direction
  }
}
