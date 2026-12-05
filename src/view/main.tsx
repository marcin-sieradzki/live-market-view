import '@fontsource/schibsted-grotesk/latin-400.css'
import '@fontsource/schibsted-grotesk/latin-500.css'
import '@fontsource/familjen-grotesk/latin-600.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-600.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { inject } from '@vercel/analytics'
import { App } from './App.tsx'
import { startFrameLoop } from './frame-loop.ts'
import { stressSettingsFrom, type StressSettings } from '../session/protocol.ts'
import { breakPanel } from './test-hooks.ts'
import { useUi } from './ui-store.ts'

const params = new URLSearchParams(location.search)
/** `?stress=1` plays a Recording at a fixed load with Stress mode's switches (ADR 0008). */
const stress = params.get('stress') === '1'
const feed = stress ? 'stress' : params.get('feed') === 'fixture' ? 'fixture' : 'live'
if (stress) useUi.setState({ stress: stressSettingsFrom((name) => params.get(name)) })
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
// For the Stress script (scripts/stress-frames.mjs): set the load and switches, read the numbers;
// and, as Stress mode plays a Recording, never the live Feed, Playwright may break its panels too.
if (stress) {
  Object.assign(window, {
    __lmv: {
      breakPanel,
      stress: {
        set: (change: Partial<StressSettings>) => useUi.getState().setStress(change),
        get: () => useUi.getState().stress,
        metrics: () => ({ ...loop.metrics, sums: { ...loop.metrics.sums } }),
      },
    },
  })
}

// Vercel Web Analytics: page views only, cookieless (Hobby plan, no custom events). Not for test
// and Stress runs, which play the fixture or a Recording rather than the live Feed.
if (feed === 'live') inject({ mode: import.meta.env.DEV ? 'development' : 'production' })

// A panel's error boundary has handled the error and shows it in the panel (ADR 0007).
const onCaughtError = (error: unknown) => console.warn('A panel crashed and shows an error', error)

createRoot(document.getElementById('root')!, { onCaughtError }).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
