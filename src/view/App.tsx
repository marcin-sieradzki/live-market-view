import { lazy, Suspense } from 'react'
import { attachAnnouncer } from './frame-loop.ts'
import { ChartPanel } from './ChartPanel.tsx'
import { PanelBoundary } from './PanelBoundary.tsx'
import { SidePanel } from './SidePanel.tsx'
import { StatusBar } from './StatusBar.tsx'
import { TopBar } from './TopBar.tsx'
import { useUi } from './ui-store.ts'

// Stress mode's controls load only with `?stress=1`, outside the main bundle (ADR 0008).
const StressBar = lazy(() => import('./StressBar.tsx'))

export function App() {
  const stress = useUi((s) => s.stress !== null)
  return (
    // At phone width the page scrolls, chart above side panel, and the status bar stays at the
    // bottom; from md up everything fits the window side by side.
    <div className="flex min-h-full flex-col gap-1.5 p-1.5 md:h-full">
      <PanelBoundary panel="top" label="Top bar" className="py-2.5">
        <TopBar />
      </PanelBoundary>
      <main className="flex flex-1 flex-col gap-1.5 md:min-h-0 md:flex-row">
        <PanelBoundary panel="chart" label="Chart" className="min-h-[420px] flex-1 md:min-h-0">
          <ChartPanel />
        </PanelBoundary>
        <PanelBoundary
          panel="side"
          label="Side panel"
          className="min-h-[480px] shrink-0 md:min-h-0 md:w-[330px]"
        >
          <SidePanel />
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
