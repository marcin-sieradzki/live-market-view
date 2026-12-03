import { create } from 'zustand'
import type { Interval, MarketId, Panel, ReplaySpeed, StressSettings } from '../session/protocol.ts'
import { initialTheme, keepTheme, onSystemTheme, showTheme, type Theme } from './theme.ts'

/** UI state a person changes; live market data never enters it (ADR 0016). */
interface UiState {
  market: MarketId
  interval: Interval
  /** The side panel's open tab. */
  panel: Panel
  theme: Theme
  themeChosen: boolean
  /** The transport bar is shown and the view shows the Recording, not live. */
  replaying: boolean
  playing: boolean
  speed: ReplaySpeed
  /** Why the last Recording file could not be loaded, until another one loads. */
  fileError: string | null
  /** The chart is at Latest, following new Candles; set by the chart's view (chart.ts). */
  following: boolean
  /** The trading UI's chunk may load: set once, after the first live Frame (ADR 0017). */
  trading: boolean
  /** Stress mode's load and switches (ADR 0008); null outside Stress mode (`?stress=1`). */
  stress: StressSettings | null
  setMarket(market: MarketId): void
  setInterval(interval: Interval): void
  setPanel(panel: Panel): void
  chooseTheme(theme: Theme): void
  setReplay(replay: Partial<Pick<UiState, 'replaying' | 'playing' | 'speed'>>): void
  setStress(change: Partial<StressSettings>): void
  setFileError(error: string | null): void
}

const start = initialTheme()
showTheme(start.theme)

export const useUi = create<UiState>()((set) => ({
  market: 'BTC-USD',
  interval: '1m',
  panel: 'book',
  theme: start.theme,
  themeChosen: start.chosen,
  replaying: false,
  playing: true,
  speed: 5,
  fileError: null,
  following: true,
  trading: false,
  stress: null,
  setMarket: (market) => set({ market }),
  setInterval: (interval) => set({ interval }),
  setPanel: (panel) => set({ panel }),
  chooseTheme: (theme) => {
    keepTheme(theme)
    showTheme(theme)
    set({ theme, themeChosen: true })
  },
  setReplay: (replay) => set(replay),
  setStress: (change) => set((s) => (s.stress ? { stress: { ...s.stress, ...change } } : {})),
  setFileError: (fileError) => set({ fileError }),
}))

onSystemTheme((theme) => {
  if (useUi.getState().themeChosen) return
  showTheme(theme)
  useUi.setState({ theme })
})
