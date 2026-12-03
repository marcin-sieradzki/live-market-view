import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Toggle } from '@ui-sdk/react/toggle'
import { INTERVALS, type Interval } from '../session/protocol.ts'
import { attachBaseCanvas, attachTopCanvas } from './chart.ts'
import { sendReplay } from './replay-commands.ts'
import { TransportBar } from './TransportBar.tsx'
import { useUi } from './ui-store.ts'

function isInterval(value: string | null): value is Interval {
  return INTERVALS.includes(value as Interval)
}

function IntervalControl() {
  const interval = useUi((s) => s.interval)
  const setInterval = useUi((s) => s.setInterval)
  return (
    <SegmentedControl
      aria-label="Candle interval"
      value={interval}
      onValueChange={(value) => {
        if (isInterval(value)) setInterval(value)
      }}
      className="rounded-[9px] border-hair bg-raise"
    >
      <SegmentedControlIndicator className="rounded-[7px] border-0 bg-fg" />
      {INTERVALS.map((id) => (
        <SegmentedControlItem
          key={id}
          value={id}
          className="font-number h-8 px-3 text-[13px] font-medium text-mut data-checked:text-panel"
        >
          {id}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}

function ReplayToggle() {
  const replaying = useUi((s) => s.replaying)
  return (
    <Toggle
      pressed={replaying}
      onPressedChange={(pressed) => sendReplay({ do: pressed ? 'enter' : 'live' })}
      className="h-8 gap-[7px] rounded-[9px] border-hair bg-raise px-3 text-[13px] font-medium text-fg data-pressed:border-transparent data-pressed:bg-fg data-pressed:text-panel"
    >
      <svg aria-hidden="true" viewBox="0 0 14 14" className="size-3.5 fill-current">
        <path d="M7 3.5v7L1.5 7zM12.5 3.5v7L7 7z" />
      </svg>
      Replay
    </Toggle>
  )
}

export function ChartPanel() {
  const market = useUi((s) => s.market)
  const interval = useUi((s) => s.interval)
  const replaying = useUi((s) => s.replaying)
  return (
    <section
      aria-label="Price chart"
      className="flex min-h-[420px] min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-hair bg-panel md:min-h-0"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-hair p-1.5">
        <IntervalControl />
        <ReplayToggle />
      </div>
      <div className="relative min-h-0 flex-1">
        <canvas
          ref={attachBaseCanvas}
          role="img"
          aria-label={`Candlestick chart of ${market}, ${interval} Candles, with volume`}
          className="absolute inset-0 size-full"
        />
        <canvas
          ref={attachTopCanvas}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full"
        />
        {replaying && <TransportBar />}
      </div>
    </section>
  )
}
