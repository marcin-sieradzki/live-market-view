import { Button } from '@ui-sdk/react/button'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider'
import { useSyncExternalStore } from 'react'
import { REPLAY_SPEEDS, type ReplaySpeed } from '../session/protocol.ts'
import { cn } from './cn.ts'
import { replayClock } from './replay-clock.ts'
import { sendReplay } from './replay-commands.ts'
import { useUi } from './ui-store.ts'

const STEP_MS = 10_000

const timeOfDay = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

function formatTime(ms: number): string {
  return Number.isFinite(ms) ? timeOfDay.format(ms) : '—'
}

function isSpeed(value: string | null): value is `${ReplaySpeed}` {
  return REPLAY_SPEEDS.some((speed) => String(speed) === value)
}

const BUTTON =
  'font-number h-8 min-w-8 rounded-[9px] border-0 bg-raise px-2.5 text-[13px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--hair)]'

function Icon({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 14 14" className="size-3.5 fill-current">
      <path d={path} />
    </svg>
  )
}

const START = 'M2 2h2v10H2zM12 2v10L5 7z'
const PAUSE = 'M2.5 2h3v10h-3zM8.5 2h3v10h-3z'
const PLAY = 'M3.5 1.5v11l9-5.5z'

/** Room the bar's height plus its margins take, so the chart draws above it (the bar would hide the volume). */
const BAR_MARGIN = 12

/** Keeps `--transport-h` on the chart area at the bar's height while the bar is shown. */
function reserveRoom(bar: HTMLDivElement | null) {
  const area = bar?.parentElement
  if (!bar || !area) return
  const observer = new ResizeObserver(() => {
    area.style.setProperty('--transport-h', `${bar.offsetHeight + BAR_MARGIN}px`)
  })
  observer.observe(bar)
  return () => {
    observer.disconnect()
    area.style.removeProperty('--transport-h')
  }
}

function useClock() {
  return useSyncExternalStore(replayClock.subscribe, replayClock.get)
}

function Scrubber() {
  const clock = useClock()
  const start = clock?.start ?? 0
  const end = Math.max(clock?.end ?? 1, start + 1)
  const playhead = clock?.playhead ?? end
  return (
    <>
      <Slider
        value={Math.min(Math.max(playhead, start), end)}
        min={start}
        max={end}
        step={100}
        largeStep={STEP_MS}
        format={formatTime}
        onValueChange={(value) => {
          if (typeof value !== 'number' || !clock) return
          sendReplay({ do: 'seek', playhead: value })
          replayClock.publish({ ...clock, playhead: value }, performance.now(), true)
        }}
        className="min-w-[140px] flex-1"
      >
        <SliderControl className="flex h-6 items-center">
          <SliderTrack className="relative h-1.5 w-full rounded-full bg-raise shadow-[inset_0_0_0_1px_var(--hair)]">
            <SliderIndicator className="h-full rounded-full bg-linear-90 from-(--live-1) via-(--live-2) to-(--live-3)" />
            <SliderThumb
              aria-label="Replay position"
              className="top-1/2 size-4 -translate-y-1/2 rounded-full bg-fg shadow-[0_1px_4px_rgb(0_0_0/0.4)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--acc)"
            />
          </SliderTrack>
        </SliderControl>
      </Slider>
      <span className="font-number text-[12px] whitespace-nowrap text-fg tabular-nums">
        {formatTime(playhead)} <span className="text-mut">/ {formatTime(clock?.end ?? NaN)}</span>
      </span>
    </>
  )
}

/**
 * Design D's floating transport bar over the bottom of the chart. It gets the Playhead from the
 * frame loop at most four times a second (ADR 0015); the Session moves it (ADR 0013).
 */
export function TransportBar() {
  const playing = useUi((s) => s.playing)
  const speed = useUi((s) => s.speed)
  const step = (by: number) => () => sendReplay({ do: 'step', by })
  return (
    <div
      ref={reserveRoom}
      role="group"
      aria-label="Replay controls"
      className="absolute right-2 bottom-1.5 left-2 md:right-[90px] md:left-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-[14px] bg-panel/80 px-2 py-1.5 shadow-[0_0_0_1px_var(--hair),0_8px_24px_rgb(0_0_0/0.25)] backdrop-blur-md"
    >
      <Button
        aria-label="Go to start"
        onClick={() => sendReplay({ do: 'seek', playhead: -Infinity })}
        className={BUTTON}
      >
        <Icon path={START} />
      </Button>
      <Button aria-label="Back 10 seconds" onClick={step(-STEP_MS)} className={BUTTON}>
        −10s
      </Button>
      <Button
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => sendReplay({ do: playing ? 'pause' : 'play' })}
        className={cn(BUTTON, 'rounded-full bg-fg px-0 text-panel')}
      >
        <Icon path={playing ? PAUSE : PLAY} />
      </Button>
      <Button aria-label="Forward 10 seconds" onClick={step(STEP_MS)} className={BUTTON}>
        +10s
      </Button>
      <SegmentedControl
        aria-label="Replay speed"
        value={String(speed)}
        onValueChange={(value) => {
          if (isSpeed(value)) sendReplay({ do: 'speed', speed: Number(value) as ReplaySpeed })
        }}
        className="rounded-[9px] border-hair bg-raise"
      >
        <SegmentedControlIndicator className="rounded-[7px] border-0 bg-fg" />
        {REPLAY_SPEEDS.map((s) => (
          <SegmentedControlItem
            key={s}
            value={String(s)}
            className="font-number h-7 px-2.5 text-[13px] font-medium text-mut data-checked:text-panel"
          >
            {s}x
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <Scrubber />
      <Button onClick={() => sendReplay({ do: 'live' })} className={BUTTON}>
        Back to live
      </Button>
    </div>
  )
}
