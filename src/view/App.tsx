import { attachAnnouncer } from './frame-loop.ts'
import { ChartPanel } from './ChartPanel.tsx'
import { PanelBoundary } from './PanelBoundary.tsx'
import { SidePanel } from './SidePanel.tsx'
import { StatusBar } from './StatusBar.tsx'
import { TopBar } from './TopBar.tsx'

export function App() {
  return (
    <div className="flex h-full flex-col gap-1.5 p-1.5">
      <TopBar />
      <main className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto md:flex-row md:overflow-visible">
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
      <PanelBoundary panel="status" label="Performance" className="flex-row py-1">
        <StatusBar />
      </PanelBoundary>
      {/* The only live region: Connection state changes, Gaps and the P key's summary (ADR 0014). */}
      <div ref={attachAnnouncer} role="status" aria-live="polite" className="sr-only" />
    </div>
  )
}
