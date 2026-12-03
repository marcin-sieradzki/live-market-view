import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { MARKETS, type MarketId } from '../session/protocol.ts'
import { cn } from './cn.ts'
import { attachConnectionLabel } from './frame-loop.ts'
import { attachTopBarStats } from './top-bar.ts'
import { GitHubLink } from './GitHubLink.tsx'
import { ThemeToggle } from './ThemeToggle.tsx'
import { useUi } from './ui-store.ts'

function isMarket(value: string | null): value is MarketId {
  return MARKETS.includes(value as MarketId)
}

function Stat({ label, field, className }: { label: string; field: string; className?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="font-number text-[10px] tracking-[0.12em] text-mut uppercase">{label}</dt>
      <dd
        data-stat={field}
        className={cn('font-number m-0 min-w-[9ch] text-[12px] text-fg tabular-nums', className)}
      >
        —
      </dd>
    </div>
  )
}

/**
 * Market switch, Session stats, Connection state and theme. React renders it when the Market
 * changes; the frame loop writes every live value (ADR 0002).
 */
export function TopBar() {
  const market = useUi((s) => s.market)
  const setMarket = useUi((s) => s.setMarket)
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[10px] border border-hair bg-panel px-3 py-2.5">
      <h1 className="sr-only">Live market view</h1>
      <p className="sr-only">
        Press P at any time to hear the price, change, best bid and ask, and Connection state.
      </p>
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
      <div ref={attachTopBarStats} className="contents">
        <div
          data-stat="pill"
          data-direction="flat"
          data-tick="up"
          className="price-pill group flex items-baseline gap-2.5 rounded-[10px] px-2.5 pt-0.5 pb-1.5"
        >
          <span className="sr-only">Last price</span>
          <span
            data-stat="last"
            className="font-figure text-[22px] leading-7 font-semibold tabular-nums text-fg"
          >
            —
          </span>
          <span className="sr-only">Change since the Session began</span>
          <span
            data-stat="change"
            className="font-number min-w-[7ch] text-[12px] text-mut tabular-nums group-data-[direction=down]:text-down group-data-[direction=up]:text-up"
          />
        </div>
        <dl className="m-0 flex flex-wrap gap-x-6 gap-y-1.5">
          <Stat label="Session high" field="high" />
          <Stat label="Session low" field="low" />
          <Stat label="Volume" field="volume" />
          <Stat label="Best bid" field="bid" className="text-up" />
          <Stat label="Best ask" field="ask" className="text-down" />
        </dl>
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
      <div className="ms-auto flex items-center gap-2">
        <ThemeToggle />
        <GitHubLink />
      </div>
    </header>
  )
}
