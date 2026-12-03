import { attachCanvas } from './frame-loop.ts'
import { useUi } from './ui-store.ts'

export function ChartPanel() {
  const market = useUi((s) => s.market)
  return (
    <section
      aria-label="Chart"
      className="relative min-h-[420px] flex-1 md:min-h-0 overflow-hidden rounded-[10px] border border-hair bg-panel"
    >
      <canvas
        ref={attachCanvas}
        role="img"
        aria-label={`Last price of ${market} over time`}
        className="absolute inset-0 size-full"
      />
    </section>
  )
}
