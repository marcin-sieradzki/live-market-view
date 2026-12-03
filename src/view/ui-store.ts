import { create } from 'zustand'
import type { Interval, MarketId, ReplaySpeed } from '../session/protocol.ts'
import { initialTheme, keepTheme, onSystemTheme, showTheme, type Theme } from './theme.ts'

/** UI state a person changes; live market data never enters it (ADR 0016). */
interface UiState {
  market: MarketId
  interval: Interval
  theme: Theme
  themeChosen: boolean
  /** The transport bar is shown and the view shows the Recording, not live. */
  replaying: boolean
  playing: boolean
  speed: ReplaySpeed
  setMarket(market: MarketId): void
  setInterval(interval: Interval): void
  chooseTheme(theme: Theme): void
  setReplay(replay: Partial<Pick<UiState, 'replaying' | 'playing' | 'speed'>>): void
}

const start = initialTheme()
showTheme(start.theme)

export const useUi = create<UiState>()((set) => ({
  market: 'BTC-USD',
  interval: '1m',
  theme: start.theme,
  themeChosen: start.chosen,
  replaying: false,
  playing: true,
  speed: 5,
  setMarket: (market) => set({ market }),
  setInterval: (interval) => set({ interval }),
  chooseTheme: (theme) => {
    keepTheme(theme)
    showTheme(theme)
    set({ theme, themeChosen: true })
  },
  setReplay: (replay) => set(replay),
}))

onSystemTheme((theme) => {
  if (useUi.getState().themeChosen) return
  showTheme(theme)
  useUi.setState({ theme })
})
