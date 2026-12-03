import { create } from 'zustand'
import type { MarketId } from '../session/protocol.ts'
import { initialTheme, keepTheme, onSystemTheme, showTheme, type Theme } from './theme.ts'

/** UI state a person changes; live market data never enters it (ADR 0016). */
interface UiState {
  market: MarketId
  theme: Theme
  themeChosen: boolean
  setMarket(market: MarketId): void
  chooseTheme(theme: Theme): void
}

const start = initialTheme()
showTheme(start.theme)

export const useUi = create<UiState>()((set) => ({
  market: 'BTC-USD',
  theme: start.theme,
  themeChosen: start.chosen,
  setMarket: (market) => set({ market }),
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
