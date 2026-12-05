import { create } from 'zustand'
import {
  changeTabs,
  firstVisit,
  type Interval,
  type MarketId,
  type OpenMarkets,
  type Panel,
  type ReplaySpeed,
  type StressSettings,
} from '../session/protocol.ts'
import {
  readSavedMarkets,
  SAVED_MARKETS_KEY,
  saveMarkets,
  type SavedMarkets,
} from './saved-markets.ts'
import { EXIT_UNIT_KEY, readExitUnit, type ExitUnit } from './exit-unit.ts'
import { trading } from './trading-bridge.ts'
import { initialTheme, keepTheme, onSystemTheme, showTheme, type Theme } from './theme.ts'

/** Markets where the Paper account has a Position or a resting Order (ADR 0018). */
export function heldMarkets(): MarketId[] {
  const account = trading.account
  if (!account) return []
  return [...account.positions.map((p) => p.market), ...account.orders.map((o) => o.market)]
}

/** UI state a person changes; live market data never enters it (ADR 0016). */
interface UiState extends OpenMarkets {
  /** The Market on screen: one of the open tabs. */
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
  /** In Replay, the Markets the Recording holds at the Playhead; null while live (ADR 0018). */
  replayMarkets: MarketId[] | null
  /** A loaded file's Markets, shown as the tabs instead of the person's own until Back to live. */
  fileMarkets: MarketId[] | null
  /** The Market the person had on screen before a file was loaded, to show again after it. */
  ownMarket: MarketId | null
  setReplayMarkets(markets: MarketId[] | null, recorded: MarketId[] | null): void
  /** Starred Markets list first in the picker (ADR 0018). */
  starred: MarketId[]
  toggleStar(market: MarketId): void
  /** The Market picker is open. */
  picking: boolean
  setPicking(picking: boolean): void
  /** Opens a Market's tab, or switches to it, and puts it on screen (ADR 0018). */
  openMarket(market: MarketId): void
  /** Closes a tab, never the last; closing the one on screen shows its neighbour. */
  closeMarket(market: MarketId): void
  /** What Take-profit and Stop-loss are typed in: price, % or P&L $; kept across visits (ADR 0019). */
  exitUnit: ExitUnit
  setExitUnit(unit: ExitUnit): void
  setInterval(interval: Interval): void
  setPanel(panel: Panel): void
  chooseTheme(theme: Theme): void
  setReplay(replay: Partial<Pick<UiState, 'replaying' | 'playing' | 'speed'>>): void
  setStress(change: Partial<StressSettings>): void
  setFileError(error: string | null): void
}

const start = initialTheme()
showTheme(start.theme)

function loadExitUnit(): ExitUnit {
  try {
    return readExitUnit(localStorage.getItem(EXIT_UNIT_KEY))
  } catch {
    return 'price'
  }
}

function loadMarkets(): SavedMarkets | null {
  try {
    return readSavedMarkets(localStorage.getItem(SAVED_MARKETS_KEY))
  } catch {
    return null
  }
}

export const useUi = create<UiState>()((set, get) => ({
  ...firstVisit(),
  market: 'BTC-USD',
  starred: [],
  ...loadMarkets(),
  toggleStar: (market) =>
    set(({ starred }) => ({
      starred: starred.includes(market)
        ? starred.filter((m) => m !== market)
        : [...starred, market],
    })),
  picking: false,
  setPicking: (picking) => set({ picking }),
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
  replayMarkets: null,
  fileMarkets: null,
  ownMarket: null,
  setReplayMarkets: (markets, recorded) => {
    const s = get()
    const patch: Partial<UiState> = {}
    if (String(markets) !== String(s.replayMarkets)) patch.replayMarkets = markets
    if (String(recorded) !== String(s.fileMarkets)) {
      patch.fileMarkets = recorded
      if (recorded && !s.fileMarkets) {
        patch.ownMarket = s.market
        if (!recorded.includes(s.market) && recorded[0]) patch.market = recorded[0]
      } else if (!recorded) {
        patch.market = s.ownMarket && s.tabs.includes(s.ownMarket) ? s.ownMarket : s.tabs[0]!
        patch.ownMarket = null
      }
    }
    if (Object.keys(patch).length > 0) set(patch)
  },
  openMarket: (market) => {
    // A loaded file's tabs are its own: showing one leaves the person's tabs as they were.
    const file = get().fileMarkets
    if (file) {
      if (file.includes(market)) set({ market })
      return
    }
    set({ ...changeTabs(get(), heldMarkets(), { do: 'open', market, at: Date.now() }), market })
  },
  closeMarket: (market) => {
    const { tabs, market: shown, fileMarkets } = get()
    if (fileMarkets) return
    const next = changeTabs(get(), heldMarkets(), { do: 'close', market })
    if (next.tabs === tabs) return
    const index = tabs.indexOf(market)
    const neighbour = next.tabs[Math.min(index, next.tabs.length - 1)]!
    set({ ...next, market: shown === market ? neighbour : shown })
  },
  exitUnit: loadExitUnit(),
  setExitUnit: (exitUnit) => {
    try {
      localStorage.setItem(EXIT_UNIT_KEY, exitUnit)
    } catch {
      // Private windows can refuse storage; the unit still holds for this visit.
    }
    set({ exitUnit })
  },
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

// Open tabs, stars and the Market on screen are kept for the next visit (ADR 0016, 0018).
useUi.subscribe((state, before) => {
  const { tabs, usedAt, starred, market, ownMarket } = state
  if (
    tabs === before.tabs &&
    usedAt === before.usedAt &&
    starred === before.starred &&
    market === before.market
  )
    return
  try {
    localStorage.setItem(
      SAVED_MARKETS_KEY,
      saveMarkets({ tabs, usedAt, starred, market: ownMarket ?? market }),
    )
  } catch {
    // Private windows can refuse storage; the choices still hold for this visit.
  }
})
