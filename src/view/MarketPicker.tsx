import { Dialog, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { MARKETS, type MarketId, type TickerView } from '../session/protocol.ts'
import { MARKET_NAMES } from './market-names.ts'
import { alsoPaint, attachTicker, streamed, tickers, write } from './tickers.ts'
import { useUi } from './ui-store.ts'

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

alsoPaint((holder, ticker) => {
  write(holder.querySelector('[data-ticker-part="volume"]'), volumeText(ticker))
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

/**
 * The Market picker (ADR 0018): every Market on offer with its price, 24h change and 24h volume,
 * by volume; picking one opens its tab and puts it on screen. The rows are ordered when it opens,
 * not as figures move; the frame loop writes the figures (ADR 0002). It loads in its own chunk,
 * with its own cap in `npm run budget`.
 */
export default function MarketPicker() {
  const shown = useUi((s) => s.market)
  const file = useUi((s) => s.fileMarkets)
  const own = useUi((s) => s.tabs)
  const recorded = useUi((s) => s.replayMarkets)
  const tabs = file ?? own
  // In Replay a Market the Recording does not hold at the Playhead cannot be shown (ADR 0018).
  const absent = (market: MarketId) =>
    (recorded !== null && !recorded.includes(market)) || (file !== null && !file.includes(market))
  const { openMarket, setPicking } = useUi.getState()
  const rows = [...MARKETS].sort((a, b) => volumeUsd(tickers[b]) - volumeUsd(tickers[a]))
  return (
    <Dialog open onOpenChange={(open) => setPicking(open)}>
      <DialogContent className="fixed inset-0 m-auto flex h-fit max-h-[80vh] w-[min(520px,calc(100vw-24px))] flex-col gap-2 rounded-[14px] border border-hair bg-panel p-3 text-fg shadow-[0_8px_24px_rgb(0_0_0/0.25)]">
        <div className="flex items-center justify-between">
          <DialogTitle className="m-0 text-[15px] font-semibold">Markets</DialogTitle>
          <DialogClose className="h-8 rounded-[8px] border-hair bg-raise px-2.5 text-[13px] text-fg">
            Close
          </DialogClose>
        </div>
        <ul className="m-0 flex list-none flex-col overflow-y-auto p-0">
          {rows.map((market) => (
            <li key={market}>
              <button
                type="button"
                disabled={absent(market)}
                ref={attachTicker}
                data-ticker={market}
                onClick={() => {
                  openMarket(market)
                  setPicking(false)
                }}
                className="font-number grid h-11 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 rounded-[8px] border-0 bg-transparent px-2 text-left text-[13px] text-fg tabular-nums hover:bg-raise disabled:opacity-50"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">{market}</span>
                  <span className="truncate text-[11.5px] text-mut">
                    {MARKET_NAMES[market]} · {status(market, shown, tabs, absent(market))}
                    <span data-ticker-part="holding" />
                  </span>
                </span>
                <span className="flex flex-col items-end">
                  <span data-ticker-part="price">—</span>
                  <span
                    data-ticker-part="change"
                    data-direction="flat"
                    className="text-[11.5px] data-[direction=down]:text-down data-[direction=up]:text-up"
                  />
                </span>
                <span className="flex flex-col items-end">
                  <span data-ticker-part="volume" className="text-mut">
                    —
                  </span>
                  <span className="text-[11.5px] text-mut">24h vol</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
