import { longFramesSupported } from './metrics.ts'
import {
  attachCandlesText,
  attachFpsSparkline,
  attachFpsText,
  attachFrameSparkline,
  attachFrameText,
  attachLongFramesText,
  attachModeText,
  attachPerPaintText,
  attachRateSparkline,
  attachRateText,
  attachRecordingText,
  attachScriptText,
} from './status-bar.ts'
import { attachStreamedText } from './tickers.ts'

const LONG_FRAMES = longFramesSupported()

function Label({ children }: { children: string }) {
  return <span className="text-[10.5px] tracking-[0.07em] text-mut uppercase">{children}</span>
}

function Spark({ attach }: { attach: (canvas: HTMLCanvasElement | null) => void }) {
  return <canvas ref={attach} aria-hidden="true" className="block h-4 w-[72px]" />
}

/**
 * The bottom status bar of design D. React renders it once; every number and sparkline in it is
 * painted by the frame loop (ADR 0002).
 */
export function StatusBar() {
  return (
    <footer
      aria-label="Performance"
      className="font-number flex flex-wrap items-center gap-x-4 gap-y-1 bg-tray px-2.5 pt-0.5 pb-1 text-[11.5px] text-fg tabular-nums"
    >
      <span
        ref={attachModeText}
        data-mode="live"
        className="group inline-flex items-center gap-[7px] font-medium"
      >
        <span
          aria-hidden="true"
          className="size-2 flex-none rounded-full bg-linear-90 from-(--live-1) via-(--live-2) to-(--live-3) group-data-[mode=paused]:bg-mut group-data-[mode=paused]:bg-none group-data-[mode=replay]:bg-acc group-data-[mode=replay]:bg-none"
        />
        <span data-mode-label className="inline-block min-w-[10ch]">
          LIVE
        </span>
      </span>
      <span className="inline-flex items-center gap-[7px]">
        <span aria-hidden="true" className="size-2 flex-none rounded-full bg-down" />
        Recording <span ref={attachRecordingText}>—</span>
      </span>
      <span ref={attachStreamedText} className="text-mut">
        Book and Trades for 0 of 10 Markets
      </span>
      <span className="ms-auto inline-flex items-center gap-2">
        <Label>FPS</Label>
        <span ref={attachFpsText} className="min-w-5 text-right">
          —
        </span>
        <Spark attach={attachFpsSparkline} />
      </span>
      <span className="inline-flex items-center gap-2">
        <Label>Frame</Label>
        <span ref={attachFrameText} className="min-w-[52px] text-right">
          —
        </span>
        <Spark attach={attachFrameSparkline} />
      </span>
      <span className="inline-flex items-center gap-2">
        <Label>Script</Label>
        <span ref={attachScriptText}>—</span>
      </span>
      <span className="inline-flex items-center gap-2">
        <Label>Feed</Label>
        <span ref={attachRateText} className="min-w-[70px] text-right">
          —
        </span>
        <Spark attach={attachRateSparkline} />
      </span>
      {LONG_FRAMES && (
        <span className="inline-flex items-center gap-2">
          <Label>Long frames</Label>
          <span ref={attachLongFramesText}>—</span>
        </span>
      )}
      <span className="text-mut">
        <span ref={attachPerPaintText}>—</span> msg per paint ·{' '}
        <span ref={attachCandlesText}>—</span> candles
      </span>
    </footer>
  )
}
