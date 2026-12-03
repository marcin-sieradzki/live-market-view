import { create } from 'zustand'
import type { Interval, MarketId, Panel } from '../session/protocol.ts'
import { initialTheme, keepTheme, onSystemTheme, showTheme, type Theme } from './theme.ts'

/** UI state a person changes; live market data never enters it (ADR 0016). */
interface UiState {
  market: MarketId
  interval: Interval
  /** The side panel's open tab. */
  panel: Panel
  theme: Theme
  themeChosen: boolean
  /** The chart is at Latest, following new Candles; set by the chart's view (chart.ts). */
  following: boolean
  setMarket(market: MarketId): void
  setInterval(interval: Interval): void
  setPanel(panel: Panel): void
  chooseTheme(theme: Theme): void
}

const start = initialTheme()
showTheme(start.theme)

export const useUi = create<UiState>()((set) => ({
  market: 'BTC-USD',
  interval: '1m',
  panel: 'book',
  theme: start.theme,
  themeChosen: start.chosen,
  following: true,
  setMarket: (market) => set({ market }),
  setInterval: (interval) => set({ interval }),
  setPanel: (panel) => set({ panel }),
  chooseTheme: (theme) => {
    keepTheme(theme)
    showTheme(theme)
    set({ theme, themeChosen: true })
  },
}))

onSystemTheme((theme) => {
  if (useUi.getState().themeChosen) return
  showTheme(theme)
  useUi.setState({ theme })
})
