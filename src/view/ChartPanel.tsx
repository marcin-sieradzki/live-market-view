import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Toggle } from '@ui-sdk/react/toggle'
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar'
import { INTERVALS, type Interval } from '../session/protocol.ts'
import {
  attachBaseCanvas,
  attachLegend,
  attachLegendField,
  attachTopCanvas,
  showAllCandles,
  showLatest,
  zoomIn,
  zoomOut,
} from './chart.ts'
import { cn } from './cn.ts'
import { RecordingFiles } from './RecordingFiles.tsx'
import { sendReplay } from './replay-commands.ts'
import { CHART_PLACE } from './trading-frames.ts'
import { TransportBar } from './TransportBar.tsx'
import { useUi } from './ui-store.ts'

function isInterval(value: string | null): value is Interval {
  return INTERVALS.includes(value as Interval)
}

function IntervalControl() {
  const interval = useUi((s) => s.interval)
  const chooseInterval = useUi((s) => s.setInterval)
  return (
    <SegmentedControl
      aria-label="Candle interval"
      value={interval}
      onValueChange={(value) => {
        if (isInterval(value)) chooseInterval(value)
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

const toolbarButton =
  'font-number h-7 rounded-[7px] px-2.5 text-[13px] font-medium text-mut hover:text-fg'

function ViewControls() {
  const following = useUi((s) => s.following)
  return (
    <Toolbar aria-label="Chart view" className="ml-auto rounded-[9px] border-hair bg-raise">
      <ToolbarButton aria-label="Zoom out" onClick={zoomOut} className={toolbarButton}>
        <svg
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="size-3.5 stroke-current stroke-[1.6]"
        >
          <path d="M2 7h10" />
        </svg>
      </ToolbarButton>
      <ToolbarButton aria-label="Zoom in" onClick={zoomIn} className={toolbarButton}>
        <svg
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="size-3.5 stroke-current stroke-[1.6]"
        >
          <path d="M2 7h10M7 2v10" />
        </svg>
      </ToolbarButton>
      <ToolbarButton onClick={showAllCandles} className={toolbarButton}>
        All
      </ToolbarButton>
      <ToolbarButton
        aria-pressed={following}
        onClick={showLatest}
        className={`${toolbarButton} aria-pressed:bg-fg aria-pressed:text-panel aria-pressed:hover:bg-fg`}
      >
        Latest
      </ToolbarButton>
    </Toolbar>
  )
}

const legendValue = 'group-data-[dir=down]:text-down group-data-[dir=up]:text-up'
const attachTime = attachLegendField.time
const attachVolume = attachLegendField.volume
const prices = [
  { label: 'O', attach: attachLegendField.open },
  { label: 'H', attach: attachLegendField.high },
  { label: 'L', attach: attachLegendField.low },
  { label: 'C', attach: attachLegendField.close },
]

function Legend({ title }: { title: string }) {
  return (
    <div
      ref={attachLegend}
      className="group font-number pointer-events-none absolute top-2 left-3 flex max-w-[calc(100%-7.5rem)] flex-wrap gap-x-3 gap-y-1 text-xs text-fg max-sm:rounded-md max-sm:bg-panel/85 max-sm:px-1.5 max-sm:py-0.5"
    >
      <span className="font-semibold">{title}</span>
      <span ref={attachTime} className="text-mut" />
      {prices.map(({ label, attach }) => (
        <span key={label}>
          <span className="text-mut">{label} </span>
          <span ref={attach} className={legendValue} />
        </span>
      ))}
      <span>
        <span className="text-mut">Vol </span>
        <span ref={attachVolume} />
      </span>
    </div>
  )
}

export function ChartPanel() {
  const market = useUi((s) => s.market)
  const interval = useUi((s) => s.interval)
  const replaying = useUi((s) => s.replaying)
  return (
    <section
      aria-label="Price chart"
      data-chart-panel=""
      className={cn(
        'flex min-h-[420px] min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-hair bg-panel lg:min-h-0',
        CHART_PLACE,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-hair p-1.5">
        <IntervalControl />
        <ReplayToggle />
        <RecordingFiles />
        <ViewControls />
      </div>
      <div data-chart-plot="" className="relative min-h-0 flex-1">
        <canvas
          ref={attachBaseCanvas}
          role="img"
          tabIndex={0}
          aria-label={`Candlestick chart of ${market}, ${interval} Candles, with volume. Arrow keys move the crosshair a Candle at a time, Shift for 10; plus and minus zoom; End returns to the latest Candle; Escape clears the crosshair.`}
          className="absolute top-0 left-0 h-[calc(100%-var(--transport-h,0px))] w-full cursor-crosshair touch-none rounded-b-[10px] outline-acc focus-visible:outline-2 focus-visible:-outline-offset-2"
        />
        <canvas
          ref={attachTopCanvas}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 h-[calc(100%-var(--transport-h,0px))] w-full"
        />
        <Legend title={`${market} · ${interval}`} />
        {replaying && <TransportBar />}
      </div>
    </section>
  )
}
