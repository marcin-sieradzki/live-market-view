import { lazy, Suspense } from 'react'
import { attachAnnouncer } from './frame-loop.ts'
import { ChartPanel } from './ChartPanel.tsx'
import { PanelBoundary } from './PanelBoundary.tsx'
import { PositionsPanel } from './PositionsPanel.tsx'
import { SidePanel } from './SidePanel.tsx'
import { StatusBar } from './StatusBar.tsx'
import { TicketColumn } from './TicketColumn.tsx'
import { TopBar } from './TopBar.tsx'
import { useUi } from './ui-store.ts'

// Stress mode's controls load only with `?stress=1`, outside the main bundle (ADR 0008).
const StressBar = lazy(() => import('./StressBar.tsx'))

export function App() {
  const stress = useUi((s) => s.stress !== null)
  return (
    // Below lg the page scrolls, the panels stacked, and the status bar stays at the bottom; from
    // lg up layout T2 fits the window (ADR 0017): chart and Book, the Positions panel under both,
    // and the ticket column on the right.
    <div className="flex min-h-full flex-col gap-1.5 p-1.5 lg:h-full">
      <PanelBoundary panel="top" label="Top bar" className="py-2.5">
        <TopBar />
      </PanelBoundary>
      <main className="flex flex-1 flex-col gap-1.5 lg:grid lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_330px_300px] lg:grid-rows-[minmax(0,1fr)_208px]">
        <PanelBoundary panel="chart" label="Chart" className="min-h-[420px] flex-1 lg:min-h-0">
          <ChartPanel />
        </PanelBoundary>
        <PanelBoundary
          panel="side"
          label="Side panel"
          className="min-h-[480px] shrink-0 lg:min-h-0"
        >
          <SidePanel />
        </PanelBoundary>
        <PanelBoundary
          panel="ticket"
          label="Order ticket"
          className="lg:col-start-3 lg:row-span-2 lg:row-start-1"
        >
          <TicketColumn />
        </PanelBoundary>
        <PanelBoundary
          panel="positions"
          label="Positions"
          className="min-h-[208px] lg:col-span-2 lg:min-h-0"
        >
          <PositionsPanel />
        </PanelBoundary>
      </main>
      {stress && (
        <PanelBoundary panel="stress" label="Stress mode" className="py-2">
          <Suspense fallback={null}>
            <StressBar />
          </Suspense>
        </PanelBoundary>
      )}
      <PanelBoundary panel="status" label="Performance" className="flex-row py-1">
        <StatusBar />
      </PanelBoundary>
      {/* The only live region: Connection state changes, Gaps and the P key's summary (ADR 0014). */}
      <div ref={attachAnnouncer} role="status" aria-live="polite" className="sr-only" />
    </div>
  )
}
