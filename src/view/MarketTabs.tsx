import { Button } from '@ui-sdk/react/button'
import { Tabs, TabsList, TabsTab } from '@ui-sdk/react/tabs'
import { lazy, Suspense } from 'react'
import { baseOf, MARKETS, type MarketId } from '../session/protocol.ts'
import { attachTicker } from './tickers.ts'
import { useUi } from './ui-store.ts'

// The Market picker loads in its own chunk on first open, with a cap of its own (ADR 0018).
const MarketPicker = lazy(() => import('./MarketPicker.tsx'))

const isMarket = (value: string | null): value is MarketId => MARKETS.includes(value as MarketId)

/**
 * The Open Markets as a tablist across the top bar, and "+ Market" for the Market picker
 * (ADR 0018). React renders the tabs when they open, close or switch; the frame loop writes each
 * tab's price and 24h change (ADR 0002).
 */
export function MarketTabs() {
  const own = useUi((s) => s.tabs)
  const file = useUi((s) => s.fileMarkets)
  const recorded = useUi((s) => s.replayMarkets)
  const market = useUi((s) => s.market)
  // A loaded file shows its own Markets, and closes none of the person's (ADR 0018).
  const tabs = file ?? own
  const closable = !file && tabs.length > 1
  const picking = useUi((s) => s.picking)
  const { openMarket, closeMarket, setPicking } = useUi.getState()
  return (
    <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:max-w-full">
      <Tabs
        value={market}
        onValueChange={(value) => {
          if (isMarket(value)) openMarket(value)
        }}
        className="min-w-0 flex-1 sm:flex-none"
      >
        <TabsList
          aria-label="Open Markets"
          className="flex min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] rounded-[9px] border border-hair bg-raise"
        >
          {tabs.map((id) => (
            <TabsTab
              key={id}
              value={id}
              ref={attachTicker}
              data-ticker={id}
              disabled={recorded ? !recorded.includes(id) : false}
              aria-keyshortcuts={closable ? 'Delete' : undefined}
              onKeyDown={(event) => {
                if (closable && (event.key === 'Delete' || event.key === 'Backspace'))
                  closeMarket(id)
              }}
              className="side-tab group/tab flex h-9 shrink-0 items-center gap-2 border-0 bg-transparent ps-3 pe-2 text-[13px] text-mut hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 data-[disabled]:opacity-50 data-[selected]:text-fg"
            >
              <span className="font-number font-semibold">{baseOf(id)}</span>
              {recorded && !recorded.includes(id) && (
                <span className="sr-only">, not in the Recording here</span>
              )}
              <span data-ticker-part="price" className="font-number text-[12px] tabular-nums" />
              <span
                data-ticker-part="change"
                data-direction="flat"
                className="font-number text-[11.5px] tabular-nums data-[direction=down]:text-down data-[direction=up]:text-up"
              />
              <span
                data-ticker-part="held"
                data-sign="flat"
                hidden
                role="img"
                aria-label="Held"
                className="size-2 shrink-0 rounded-full bg-mut data-[sign=down]:bg-down data-[sign=up]:bg-up"
              />
              {closable && (
                // Not a button of its own: a tablist holds only tabs. Delete closes it by keyboard.
                <span
                  aria-hidden="true"
                  title={`Close ${id}`}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation()
                    closeMarket(id)
                  }}
                  className="grid size-5 place-items-center rounded-[5px] text-mut hover:bg-panel hover:text-fg"
                >
                  <svg viewBox="0 0 12 12" className="size-2.5 stroke-current stroke-[1.6]">
                    <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
                  </svg>
                </span>
              )}
            </TabsTab>
          ))}
        </TabsList>
      </Tabs>
      <Button
        type="button"
        aria-haspopup="dialog"
        aria-keyshortcuts="/"
        onClick={() => setPicking(true)}
        className="font-number h-9 shrink-0 rounded-[9px] border-hair bg-raise px-3 text-[13px] whitespace-nowrap text-fg"
      >
        + Market
      </Button>
      {picking && (
        <Suspense fallback={null}>
          <MarketPicker />
        </Suspense>
      )}
    </div>
  )
}
