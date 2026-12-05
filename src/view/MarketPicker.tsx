import { Dialog, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Toggle } from '@ui-sdk/react/toggle'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { MARKETS, type MarketId, type TickerView } from '../session/protocol.ts'
import { MARKET_NAMES } from './market-names.ts'
import { alsoPaint, attachTicker, streamed, tickers, write } from './tickers.ts'
import { trading } from './trading-bridge.ts'
import { pickerRows, type PickerFilter } from './picker-rows.ts'
import { extendLine, sparkPath, type Line } from './sparkline.ts'
import { heldMarkets, useUi } from './ui-store.ts'

/** 24h volume in USD, to rank Markets by: base volume times price, both in their units. */
function volumeUsd(ticker: TickerView | undefined): number {
  if (!ticker?.increments) return 0
  return (
    Number(ticker.increments.size) * ticker.volume * Number(ticker.increments.price) * ticker.price
  )
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** 24h volume in USD, short: "$244.1M". */
function volumeText(ticker: TickerView | undefined): string {
  return ticker?.increments ? '$' + compact.format(volumeUsd(ticker)) : '—'
}

// Each Market's last hour, fetched by the worker on the picker's first open (ADR 0018).
const lines: Partial<Record<MarketId, Line>> = {}
let asked = false
const minuteNow = () => Math.floor(Date.now() / 60_000)

/** Draws a row's line, ending at the ticker's price; it stays empty until its Candles come. */
function drawLine(holder: Element, ticker: TickerView | undefined): void {
  const path = holder.querySelector('[data-ticker-part="spark"]')
  const line = lines[(holder as HTMLElement).dataset.ticker as MarketId]
  if (!path || !line) return
  const last = ticker?.price ?? line.closes.at(-1) ?? 0
  const d = sparkPath(extendLine(line, last, minuteNow()), 60, 20)
  if (path.getAttribute('d') !== d) path.setAttribute('d', d)
}

trading.sparkline = (market, closes) => {
  lines[market] = { closes, minute: minuteNow() }
  const holder = document.querySelector(`[data-row][data-ticker="${market}"]`)
  if (holder) drawLine(holder, tickers[market])
}

alsoPaint((holder, ticker) => {
  write(holder.querySelector('[data-ticker-part="volume"]'), volumeText(ticker))
  drawLine(holder, ticker)
})

/** What a row says of its Market: on screen, an open tab, or only on the ticker (ADR 0018). */
function status(
  market: MarketId,
  shown: MarketId,
  tabs: readonly MarketId[],
  absent: boolean,
): string {
  if (absent) return 'Not in the Recording here'
  if (market === shown) return 'On screen'
  if (tabs.includes(market)) return 'Open tab'
  return streamed.includes(market) ? 'Streaming' : 'Ticker only'
}

const FILTERS: { value: PickerFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'starred', label: 'Starred' },
  { value: 'held', label: 'Held' },
]
const isFilter = (value: unknown): value is PickerFilter => FILTERS.some((f) => f.value === value)

/** Up and Down move between the search field and the rows that can be picked; Enter picks. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('input, [data-row]:not(:disabled)'),
  ]
  if (stops.length < 2) return
  event.preventDefault()
  const at = stops.indexOf(document.activeElement as HTMLElement)
  const step = event.key === 'ArrowDown' ? 1 : -1
  stops[(at + step + stops.length) % stops.length]!.focus()
}

/**
 * The Market picker (ADR 0018): every Market on offer with its price, 24h change and 24h volume,
 * searched by base asset or name, starred Markets first, then by volume; picking one opens its
 * tab and puts it on screen. The rows are ordered when it opens, not as figures move; the frame
 * loop writes the figures (ADR 0002). It loads in its own chunk, with its own cap in
 * `npm run budget`.
 */
export default function MarketPicker() {
  const shown = useUi((s) => s.market)
  const file = useUi((s) => s.fileMarkets)
  const own = useUi((s) => s.tabs)
  const recorded = useUi((s) => s.replayMarkets)
  const starred = useUi((s) => s.starred)
  const { openMarket, setPicking, toggleStar } = useUi.getState()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<PickerFilter>('all')
  const [volumes] = useState(() => MARKETS.map((market) => volumeUsd(tickers[market])))
  const tabs = file ?? own
  // In Replay a Market the Recording does not hold at the Playhead cannot be shown (ADR 0018).
  const absent = (market: MarketId) =>
    (recorded !== null && !recorded.includes(market)) || (file !== null && !file.includes(market))
  const rows = pickerRows({
    query,
    filter,
    starred,
    held: heldMarkets(),
    volume: (market) => volumes[MARKETS.indexOf(market)]!,
  })
  useEffect(() => {
    if (asked) return
    asked = true
    trading.post?.({ type: 'sparklines' })
  }, [])
  const pick = (market: MarketId) => {
    openMarket(market)
    setPicking(false)
  }
  return (
    <Dialog open onOpenChange={(open) => setPicking(open)}>
      <DialogContent
        initialFocus="#market-search"
        onKeyDown={moveFocus}
        className="fixed inset-0 flex h-full w-full flex-col gap-2 border-hair bg-panel p-3 text-fg sm:m-auto sm:h-fit sm:max-h-[80vh] sm:w-[min(520px,calc(100vw-24px))] sm:rounded-[14px] sm:border sm:shadow-[0_8px_24px_rgb(0_0_0/0.25)]"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="m-0 text-[15px] font-semibold">Markets</DialogTitle>
          <DialogClose className="h-8 rounded-[8px] border-hair bg-raise px-2.5 text-[13px] text-fg">
            Close
          </DialogClose>
        </div>
        <input
          id="market-search"
          type="search"
          aria-label="Search Markets"
          placeholder="Search by asset or name"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = rows.find((market) => !absent(market))
            if (event.key === 'Enter' && first) pick(first)
          }}
          className="h-[34px] w-full min-w-0 rounded-[9px] border-0 bg-raise px-2.5 text-[13px] text-fg shadow-[inset_0_0_0_1px_var(--hair)] placeholder:text-mut"
        />
        <SegmentedControl
          aria-label="Show"
          value={filter}
          onValueChange={(value) => {
            if (isFilter(value)) setFilter(value)
          }}
          className="grid w-[210px] grid-cols-3 rounded-[9px] border-hair bg-raise p-[2px]"
        >
          <SegmentedControlIndicator className="rounded-[7px] border-0 bg-panel shadow-[0_0_0_1px_var(--hair)]" />
          {FILTERS.map(({ value, label }) => (
            <SegmentedControlItem
              key={value}
              value={value}
              className="h-7 text-[12.5px] font-medium text-mut data-checked:text-fg"
            >
              {label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <p role="status" className="m-0 text-[12px] text-mut">
          {rows.length === 0 ? 'No Markets match.' : ''}
        </p>
        <ul className="m-0 flex list-none flex-col overflow-y-auto p-0">
          {rows.map((market) => (
            <li key={market} className="flex items-center gap-1">
              <button
                type="button"
                data-row=""
                disabled={absent(market)}
                ref={attachTicker}
                data-ticker={market}
                onClick={() => pick(market)}
                className="font-number grid h-11 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-3 rounded-[8px] border-0 bg-transparent px-2 text-left text-[13px] text-fg tabular-nums hover:bg-raise disabled:opacity-50"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">{market}</span>
                  <span className="truncate text-[11.5px] text-mut">
                    {MARKET_NAMES[market]} · {status(market, shown, tabs, absent(market))}
                    <span data-ticker-part="holding" />
                  </span>
                </span>
                <svg
                  viewBox="0 0 60 20"
                  aria-hidden="true"
                  className="h-5 w-[60px] overflow-visible"
                >
                  <path
                    data-ticker-part="spark"
                    className="fill-none stroke-current stroke-[1.2] text-mut"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <span className="flex flex-col items-end">
                  <span data-ticker-part="price">—</span>
                  <span
                    data-ticker-part="change"
                    data-direction="flat"
                    className="text-[11.5px] data-[direction=down]:text-down data-[direction=up]:text-up"
                  />
                </span>
                <span className="hidden flex-col items-end sm:flex">
                  <span data-ticker-part="volume" className="text-mut">
                    —
                  </span>
                  <span className="text-[11.5px] text-mut">24h vol</span>
                </span>
              </button>
              <Toggle
                aria-label={`Star ${market}`}
                pressed={starred.includes(market)}
                onPressedChange={() => toggleStar(market)}
                className="grid size-8 shrink-0 place-items-center rounded-[8px] border-0 bg-transparent text-mut hover:bg-raise data-pressed:bg-transparent data-pressed:text-fg"
              >
                <svg
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                  className={`size-4 stroke-current stroke-[1.4] ${starred.includes(market) ? 'fill-current' : 'fill-none'}`}
                >
                  <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
                </svg>
              </Toggle>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
