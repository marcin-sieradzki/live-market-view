import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { MARKETS, type MarketId } from '../session/protocol.ts'
import { attachConnectionLabel, attachPriceLabel } from './frame-loop.ts'
import { ThemeToggle } from './ThemeToggle.tsx'
import { useUi } from './ui-store.ts'

function isMarket(value: string | null): value is MarketId {
  return MARKETS.includes(value as MarketId)
}

export function TopBar() {
  const market = useUi((s) => s.market)
  const setMarket = useUi((s) => s.setMarket)
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[10px] border border-hair bg-panel px-3 py-2.5">
      <SegmentedControl
        aria-label="Market"
        value={market}
        onValueChange={(value) => {
          if (isMarket(value)) setMarket(value)
        }}
        className="rounded-[9px] border-hair bg-raise"
      >
        <SegmentedControlIndicator className="rounded-[7px] border-0 bg-fg" />
        {MARKETS.map((id) => (
          <SegmentedControlItem
            key={id}
            value={id}
            className="font-number h-8 px-3 text-[13px] font-medium text-mut data-checked:text-panel"
          >
            {id}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <div className="flex items-baseline gap-2 rounded-[8px] bg-raise px-3 py-1">
        <span className="sr-only">Last price</span>
        <span
          ref={attachPriceLabel}
          className="font-figure text-[22px] leading-7 font-semibold tabular-nums text-fg"
        >
          —
        </span>
      </div>
      <div className="flex flex-col">
        <span className="font-number text-[10px] tracking-[0.12em] text-mut uppercase">
          Connection
        </span>
        <span
          ref={attachConnectionLabel}
          data-state="offline"
          className="font-number text-[13px] text-fg data-[state=connecting]:text-mut data-[state=live]:text-up data-[state=offline]:text-down data-[state=stale]:text-down"
        >
          offline
        </span>
      </div>
      <ThemeToggle className="ms-auto" />
    </header>
  )
}
