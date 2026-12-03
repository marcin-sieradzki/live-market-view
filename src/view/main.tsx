import '@fontsource/schibsted-grotesk/latin-400.css'
import '@fontsource/schibsted-grotesk/latin-500.css'
import '@fontsource/familjen-grotesk/latin-600.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-600.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { startFrameLoop } from './frame-loop.ts'
import { breakPanel } from './test-hooks.ts'

const params = new URLSearchParams(location.search)
const feed = params.get('feed') === 'fixture' ? 'fixture' : 'live'
/** Seconds into the fixture, or undefined. */
const seconds = (name: string) => {
  const value = Number(params.get(name) ?? NaN)
  return Number.isFinite(value) ? value : undefined
}
/** A Recording file's URL from `?recording=`, only on this site. */
function sameOrigin(value: string | null): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value, location.href)
    return url.origin === location.origin ? url.href : undefined
  } catch {
    return undefined
  }
}
const loop = startFrameLoop(
  feed,
  { gapAt: seconds('gap'), silenceAt: seconds('silence') },
  sameOrigin(params.get('recording')),
)

// Hooks for Playwright to break a panel or the worker; only with the fixture Feed, or in dev.
if (feed === 'fixture' || import.meta.env.DEV) {
  Object.assign(window, { __lmv: { breakPanel, crashWorker: loop.crashWorker } })
}

// A panel's error boundary has handled the error and shows it in the panel (ADR 0007).
const onCaughtError = (error: unknown) => console.warn('A panel crashed and shows an error', error)

createRoot(document.getElementById('root')!, { onCaughtError }).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
