import { ChartPanel } from './ChartPanel.tsx'
import { StatusBar } from './StatusBar.tsx'
import { TopBar } from './TopBar.tsx'

export function App() {
  return (
    <div className="flex h-full flex-col gap-1.5 p-1.5">
      <TopBar />
      <main className="flex min-h-0 flex-1">
        <ChartPanel />
      </main>
      <StatusBar />
    </div>
  )
}
