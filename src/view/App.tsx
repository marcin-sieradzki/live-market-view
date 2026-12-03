import { lazy, Suspense } from 'react'
import { attachAnnouncer } from './frame-loop.ts'
import { ChartPanel } from './ChartPanel.tsx'
import { PanelBoundary } from './PanelBoundary.tsx'
import { SidePanel } from './SidePanel.tsx'
import { StatusBar } from './StatusBar.tsx'
import { CHART_PLACE, POSITIONS_PLACE, SIDE_PLACE, TICKET_PLACE } from './trading-frames.ts'
import { cn } from './cn.ts'
import { TopBar } from './TopBar.tsx'
import { useUi } from './ui-store.ts'

// Stress mode's controls load only with `?stress=1`, outside the main bundle (ADR 0008).
const StressBar = lazy(() => import('./StressBar.tsx'))
// The trading UI loads in its own chunk after the first live Frame (ADR 0017); until then
// empty boxes of the same size hold its place.
const Trading = lazy(() => import('./trading.tsx'))
const PhoneTradeBar = lazy(() =>
  import('./trading.tsx').then((chunk) => ({ default: chunk.PhoneTradeBar })),
)
// On a phone, Buy and Sell's place above the status bar until the trading chunk loads.
const BAR_HOLDER = <div className="h-10 md:hidden" />
const HOLDERS = (
  <>
    <div className={TICKET_PLACE} />
    <div className={POSITIONS_PLACE} />
  </>
)

export function App() {
  const stress = useUi((s) => s.stress !== null)
  const trading = useUi((s) => s.trading)
  return (
    // Below lg the page scrolls and the status bar stays at the bottom, with Buy and Sell above it
    // on a phone; from lg up layout T2 fits the window (ADR 0017): chart and Book, the Positions
    // panel under both, and the ticket column on the right. trading-frames.ts places each panel.
    <div className="flex min-h-full flex-col gap-1.5 p-1.5 lg:h-full">
      <PanelBoundary panel="top" label="Top bar" className="py-2.5">
        <TopBar />
      </PanelBoundary>
      <main className="flex flex-1 flex-col gap-1.5 md:grid md:grid-cols-[minmax(0,1fr)_300px] lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_330px_300px] lg:grid-rows-[minmax(0,1fr)_208px]">
        <PanelBoundary
          panel="chart"
          label="Chart"
          className={cn('min-h-[420px] flex-1 lg:min-h-0', CHART_PLACE)}
        >
          <ChartPanel />
        </PanelBoundary>
        <PanelBoundary
          panel="side"
          label="Side panel"
          className={cn('min-h-[480px] shrink-0 lg:min-h-0', SIDE_PLACE)}
        >
          <SidePanel />
        </PanelBoundary>
        <PanelBoundary
          panel="trading"
          label="Paper trading"
          className="max-md:order-1 md:col-start-2 md:row-start-3 lg:col-start-3 lg:row-span-2 lg:row-start-1"
        >
          <Suspense fallback={HOLDERS}>{trading ? <Trading /> : HOLDERS}</Suspense>
        </PanelBoundary>
      </main>
      {stress && (
        <PanelBoundary panel="stress" label="Stress mode" className="py-2">
          <Suspense fallback={null}>
            <StressBar />
          </Suspense>
        </PanelBoundary>
      )}
      <div className="sticky bottom-0 z-10 flex flex-col gap-1.5 bg-tray max-lg:-mb-1.5 max-lg:pb-1.5 lg:static">
        <Suspense fallback={BAR_HOLDER}>{trading ? <PhoneTradeBar /> : BAR_HOLDER}</Suspense>
        <PanelBoundary panel="status" label="Performance" className="flex-row py-1">
          <StatusBar />
        </PanelBoundary>
      </div>
      {/* The only live region: Connection state changes, Gaps and the P key's summary (ADR 0014). */}
      <div ref={attachAnnouncer} role="status" aria-live="polite" className="sr-only" />
    </div>
  )
}
