# Live market view

A live crypto market view, built to measure and show rendering performance in a trading UI:

- a candlestick chart drawn by hand on canvas, with no chart library: pan, zoom, crosshair and volume, smooth with thousands of candles;
- a live order book that updates many times a second, batched per animation frame;
- replay: record a session, then play it back at 1x, 5x and 20x with a scrubber;
- a performance panel with FPS, frame time and messages per second.
- a Paper account: $10,000 of pretend USD to trade against the live Book, with leverage, Take-profit, Stop-loss and Liquidation.
- ten Markets, opened as tabs from a Market picker with live prices, 24h change and a 1-hour line.

Data comes from Coinbase Advanced Trade's public WebSocket (no account needed). Dark and light themes, WCAG 2.2 AA.

## Markets

Ten Markets are on offer, all priced in USD: BTC, ETH, ZEC, SOL, XRP, HYPE, NEAR, SUI, LINK and ADA ([ADR 0018](docs/adr/0018-open-and-held-markets-stream-in-full.md)). One WebSocket carries them all.

- **Open Markets** are the tabs across the top bar. A first visit opens BTC-USD and ETH-USD. Each tab shows its Market's price and 24h change; Delete or the tab's cross closes it, but never the last. Opening a fifth closes the tab used longest ago.
- **Held Markets** have a Position or a resting Order. A Held Market keeps streaming after its tab closes, its tab is never the one the cap closes, and the tab shows a dot in its P&L colour. If all four tabs are Held, a fifth opens anyway.
- **Streamed Markets** are the Open and Held Markets: only they stream their Book and Trades, and only they are recorded. Every Market streams its ticker (price, 24h change and volume), which the tabs and the picker show. The status bar counts the streamed Markets.
- **The Market picker** opens from "+ Market" or with `/` (anywhere but a text field). Search by base asset or name (`sol` or `solana`). Filter to All, Starred or Held Markets. Starred Markets come first, then the rest by 24h volume in USD. Up and Down move between the search and the rows, Enter picks and Esc closes. Each row has a 1-hour line, drawn from 60 1-minute Candles fetched on the picker's first open and then moved on by the ticker. On a phone the picker is a full-screen sheet.
- **Kept for the next visit:** the open tabs, the starred Markets and the Market on screen, in localStorage.
- **Replay** keeps one Playhead for every Market. A tab whose Market the Recording does not hold at the Playhead is disabled and says so. A loaded `.lmvr` file shows its own Markets as tabs until Back to live.
- **A Fill off screen** (a limit Order, Take-profit, Stop-loss or Liquidation in another Market) is announced with its Market, and its toast has Show, which opens that Market's tab.

## Paper trading

The ticket column on the right trades a Paper account: $10,000 of pretend USD, in any of the ten Markets, against the live Market. It works like a perpetual-futures screen ([ADR 0017](docs/adr/0017-paper-trading-runs-in-the-worker-as-perpetuals.md)):

- **Orders.** A market Order fills at once. A limit Order rests until a Trade goes through its price or it is cancelled; one that already crosses the Book fills at once, as a market Order would. Size is typed in USD or in the Market's base asset and rounded to that Market's increments; under $10 is refused. At most 20 Orders rest at once, each with its Margin and fee set aside.
- **Positions.** One per Market, long or short: an Order on the other side reduces it, and a large enough one flips it. Leverage is 1x to 10x and stays with the Position. Margin is isolated: each Position's is set aside on its own, so one Liquidation cannot reach the rest of the balance.
- **Take-profit and Stop-loss** go on an Order or an open Position, one of each. They trigger on Trades, as a real stop does, and close by walking the Book. The ticket and the Positions tab's Edit form take them as a price, a % or a P&L in dollars, and remember which.
- **Liquidation** comes when a Position's Margin left falls below 0.5% of its size at the Mid price. It closes like a market Order, and what is left of the Margin returns to the balance.

**How a Fill is worked out.** A market Order walks the live Book Level by Level, so size costs slippage; the ticket shows the Fill price, slippage, fee, Margin and liquidation price before you place it. A limit Order fills whole at its own price when a real Trade prints strictly through it: a Trade at its price is not enough, since an order there would still be waiting in the queue. Fees are 0.05% when taking from the Book and 0.02% when a resting limit Order fills. P&L is valued at the Mid price. While a Book is Stale, Orders on it are refused and nothing fills, triggers or liquidates until it is rebuilt.

**Exits on the chart.** A Position's Take-profit and Stop-loss lines can be grabbed on the chart and dragged ([ADR 0019](docs/adr/0019-exits-are-dragged-on-the-chart-and-the-budget-is-a-target.md)); a Position without one shows a **+ TP** or **+ SL** chip on its entry label to pull it out of. A drag only previews: the line and its P&L follow the pointer on the Market's tick, and letting go opens an edit card with that price. Save or Enter applies it, Esc puts the line back, so a slipped mouse never moves a live stop. A click on a line opens the same card without dragging. A price the Paper account would refuse (a Stop-loss at or past the liquidation price, an exit on the wrong side of the Mid price) turns the line amber and switches Save off, with the reason. **Stop-loss to breakeven** appears once the Mid price is past Breakeven, the price at which closing nets $0 after both fees, and puts the stop there in one click; **Remove both** clears the exits.

- **Units.** % is the price move from the estimated fill (the entry, for an open Position), without leverage: +1 is the price up 1%, so a long's Stop-loss is typed as -1. P&L $ is what the whole Position would make there after both fees, the number on the chart's labels and in the History: 25 for a gain, -25 for a loss. Under each field are the other two views of what was typed.
- **Reach.** A mouse grabs a line within 12 px of it (a 24 px target), a finger within 22 px (44 px), and the nearest line wins. A finger grabs only after a long press of half a second, so a plain drag still pans the chart; on a phone the card opens as a sheet from the bottom. The entry, liquidation and limit Order lines stay fixed.
- **Without a pointer.** The Positions tab's Edit form does all of it from the keyboard, with the same units and the Breakeven button.

**Saved and caught up.** The worker keeps the account in IndexedDB, written after every change and at least once a minute while anything is open; without storage (some private windows) it runs in memory and says so. When you come back, the time the tab was closed is caught up from the Exchange API's 1-minute Candles before the account goes live, and one toast says what happened while you were away. Reset puts it back to $10,000 with nothing open.

**Live only.** In Replay and Stress mode the ticket is off; live Positions keep being checked underneath, and during Replay Close, Cancel, Take-profit and Stop-loss edits and Reset still work. Fills, Take-profits, Stop-losses and Liquidations show as toasts and are announced politely, without prices ([ADR 0014](docs/adr/0014-prices-are-never-announced-automatically.md)). B and S focus the ticket on Buy or Sell, Enter in any ticket field places the Order and Esc leaves the ticket; no single key trades.

### Where the simulation knows less than an exchange

- **No queue position.** A limit Order never fills on a Trade at its own price, however long it has waited, and fills whole on the first Trade through it, however small that Trade.
- **Our Orders don't move the Book.** The Levels a market Order walked are still there for the next one, and nobody reacts to them.
- **No funding, no mark price.** Positions cost nothing to hold, and they are valued and liquidated at the Mid price, with no insurance fund or auto-deleveraging.
- **No latency.** An Order fills against the Book the worker holds at that moment.
- **Stale Books pause everything.** A Stop-loss the price crossed while a Book was Stale fills on the first Trade that reaches it after the rebuild, against that Book, so it can fill worse than a real stop would.
- **Catch-up knows only 1-minute Candles.** The order of the low and the high inside a minute is guessed, everything crossed fills at exactly its own price with no slippage, and when one Candle crossed both a Take-profit and a Stop-loss (or the liquidation price), the loss counts.
- **Catch-up reaches 10 days.** Past ten days from the last save the account is not caught up; it carries on from the live price.
- **Catch-up retries what it could not fetch.** When the Exchange does not give every Candle, the account is told so once and the next load fetches the missing time again.
- **One browser.** The account lives in this browser's storage; another browser or device starts its own.

## Architecture at a glance

Two views of the same app: the frontend on the main thread, and the data side in the Web Worker. There is no server of our own ([ADR 0001](docs/adr/0001-client-only-vite-app.md)): Coinbase's market data is public, so the app is a static build on Vercel and the worker does the work a backend would. The full diagram, with every module linked, is in [How it works](#how-it-works).

### Frontend: main thread

```mermaid
flowchart LR
  subgraph MT["Browser main thread"]
    LOOP["Frame loop<br/>one requestAnimationFrame loop<br/>pulls once per Frame"]
    subgraph PAINT["Painters: write canvas and DOM directly"]
      CHART["Candlestick chart<br/>Canvas 2D, two layers<br/>pan · zoom · crosshair"]
      BOOK["Book table<br/>changed cells only"]
      OTHER["Trades · depth chart<br/>top bar · status bar"]
    end
    SHELL["React 19 shell<br/>layout, tabs, dialogs"]
    STORE["Zustand store<br/>UI state only:<br/>Market, Interval, tab, theme"]
    subgraph LAZY["Loaded after the first live Frame"]
      TRADE["Paper trading UI<br/>ticket · Positions · toasts"]
      PICK["Market picker"]
    end
  end
  WK["Web Worker<br/>see the data side below"]

  LOOP ==>|"pull: Market and tab on screen"| WK
  WK ==>|"Frame update: changes only, or null"| LOOP
  LOOP --> CHART & BOOK & OTHER
  LOOP --> TRADE
  STORE --> LOOP
  SHELL <--> STORE
  SHELL -.->|ref callbacks| PAINT
  TRADE -.->|"Orders · exits · cancel"| WK

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  class LOOP,CHART,BOOK,OTHER,SHELL,STORE,TRADE,PICK view
  class WK session
```

### Data side: Coinbase to the Web Worker

```mermaid
flowchart LR
  subgraph CB["Coinbase (public, no account)"]
    WS(["Advanced Trade WebSocket<br/>ticker · market_trades · level2"])
    REST(["Exchange REST API<br/>increments · 1m Candles"])
  end
  subgraph WK["Web Worker"]
    ADAPT["Feed adapter<br/>parse · sequence check · watchdog<br/>reconnect with backoff"]
    STATE["Market state<br/>Books, Trades, Candles<br/>integer ticks, no I/O"]
    REC["Recording<br/>last 5 min + Snapshots"]
    REPLAY["Replay<br/>a second market state,<br/>same code as live"]
    ACCT["Paper account<br/>Positions · Orders · Margin<br/>checked on every Trade"]
    FU["Frame updater<br/>diffs what was last sent"]
  end
  IDB[("IndexedDB<br/>saved Paper account")]
  FILE[("Recording file<br/>.lmvr, gzipped columns")]
  MT["Main thread<br/>Frame loop"]

  WS -->|raw text| ADAPT
  REST -->|"backfill on start"| STATE
  ADAPT -->|market events| STATE
  ADAPT --> REC
  REC --> REPLAY
  REC <--> FILE
  STATE --> ACCT
  STATE -->|live| FU
  REPLAY -->|replaying| FU
  ACCT --> FU
  ACCT <--> IDB
  FU ==>|"once per Frame"| MT

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  class WS,REST,IDB,FILE ext
  class ADAPT feed
  class STATE,ACCT market
  class REC,REPLAY,FU session
  class MT view
```

## How it works

Everything that touches the market runs in a Web Worker; the main thread only paints. Once per Frame the main thread asks the worker what changed, and the worker answers with just that. Click a box to open its module; the ADR that decided it is named in the box or its group.

```mermaid
flowchart TB
  subgraph CB["Coinbase"]
    WS(["Advanced Trade WebSocket<br/>heartbeats · market_trades · level2"])
    REST(["Exchange REST API<br/>increments · 1m Candles"])
  end

  subgraph WK["Web Worker · src/worker.ts · ADR 0004"]
    subgraph FEEDL["feed · ADR 0003"]
      ADAPT["Feed adapter<br/>parse → market events<br/>sequence check · watchdog"]
      BACK["Backfill<br/>3,000 1m Candles · increments"]
    end
    subgraph MARKETL["market · ADRs 0006, 0011"]
      LIVE["Market state<br/>Book · Trades · Candles<br/>Session stats, in ticks"]
    end
    subgraph SESSIONL["session · ADRs 0005, 0013"]
      REC["Recording<br/>last 5 min + Snapshots"]
      REPLAY["Replay<br/>a second market state"]
      FU["Frame updater<br/>changes since last pull"]
    end
    subgraph TRADEW["trading chunk · loads on the first live Frame · ADR 0017"]
      DESK["Paper desk<br/>commands · saves · news"]
      ACCT["Paper account<br/>Positions · Orders · Margin<br/>pure, in the market layer"]
      CATCH["Catch-up<br/>1m Candles since the save"]
    end
  end
  IDB[("IndexedDB<br/>the saved Paper account")]

  subgraph MT["Main thread"]
    LOOP["Frame loop<br/>one rAF loop · ADR 0002"]
    subgraph PAINTERS["painters · write canvas and DOM directly"]
      CHART["Chart<br/>two canvases · ADR 0012"]
      BOOK["Book table<br/>changed cells only"]
      TRADES["Trades table"]
      DEPTH["Depth chart"]
      TOPBAR["Top bar<br/>price · Connection state"]
      STATUS["Status bar<br/>FPS · frame time · msgs/s"]
    end
    SHELL["React shell<br/>ui-sdk + Tailwind · ADR 0015"]
    STORE["UI store · Zustand<br/>UI state only · ADR 0016"]
    subgraph TRADEV["trading chunk · lazy, after the first live Frame"]
      TICKET["Ticket column<br/>a sheet on a phone"]
      POS["Positions panel<br/>Positions · Orders · History · Stats"]
      TOASTS["Toasts"]
    end
    ANN["Live region<br/>polite · ADR 0014"]
  end

  WS -->|raw text| ADAPT
  REST -->|on start| BACK
  ADAPT -->|recorded| REC
  ADAPT -->|market events| LIVE
  BACK -->|1m Candles| LIVE
  REC -->|from a Snapshot| REPLAY
  LIVE -->|live| FU
  REPLAY -->|replaying| FU
  FU ==>|"Frame update<br/>changes only, or null"| LOOP
  LOOP ==>|"pull once per Frame<br/>ADR 0010"| FU
  LOOP --> CHART & BOOK & TRADES & DEPTH & TOPBAR & STATUS
  STORE -->|Market · Interval · tab · theme| LOOP
  SHELL <--> STORE
  SHELL -.->|ref callbacks| PAINTERS
  LIVE -->|"each Trade and Book change"| ACCT
  REST -->|"1m Candles since the save"| CATCH
  CATCH --> ACCT
  DESK <--> ACCT
  DESK <-->|"after every change"| IDB
  ACCT -->|"account · estimate · news"| FU
  LOOP -->|"account · estimate"| TICKET & POS
  LOOP -->|news| TOASTS & ANN
  TICKET & POS -.->|"Orders · close · cancel<br/>exits · Reset"| DESK

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  classDef alert fill:#e11d481a,stroke:#e11d48
  class WS,REST ext
  class ADAPT,BACK feed
  class LIVE market
  class REC,REPLAY,FU,DESK,CATCH session
  class ACCT market
  class IDB ext
  class LOOP,CHART,BOOK,TRADES,DEPTH,TOPBAR,STATUS,SHELL,STORE,TICKET,POS,TOASTS,ANN view

  click WS "https://github.com/marcin-sieradzki/live-market-view/blob/main/docs/coinbase-feed.md"
  click REST "https://github.com/marcin-sieradzki/live-market-view/blob/main/docs/coinbase-feed.md"
  click ADAPT "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/feed.ts"
  click BACK "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/backfill.ts"
  click LIVE "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/market/market-state.ts"
  click REC "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/recording.ts"
  click REPLAY "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/session.ts"
  click FU "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/frame-update.ts"
  click LOOP "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/frame-loop.ts"
  click CHART "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/chart.ts"
  click BOOK "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/book-table.ts"
  click TRADES "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/trades-table.ts"
  click DEPTH "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/depth-chart.ts"
  click TOPBAR "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/top-bar.ts"
  click STATUS "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/status-bar.ts"
  click SHELL "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/App.tsx"
  click STORE "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/ui-store.ts"
  click DESK "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/trading.ts"
  click ACCT "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/market/paper-account.ts"
  click CATCH "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/market/paper-catch-up.ts"
  click TICKET "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/TicketColumn.tsx"
  click POS "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/PositionsPanel.tsx"
  click TOASTS "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/trading-toasts.tsx"
  click ANN "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/frame-loop.ts"
  style CB fill:#64748b0d,stroke:#64748b,stroke-dasharray:4 3
  style WK fill:#64748b0d,stroke:#94a3b8
  style MT fill:#64748b0d,stroke:#94a3b8
  style FEEDL fill:transparent,stroke:#d97706
  style MARKETL fill:transparent,stroke:#059669
  style SESSIONL fill:transparent,stroke:#3b82f6
  style PAINTERS fill:transparent,stroke:#8b5cf6
  style TRADEW fill:transparent,stroke:#94a3b8,stroke-dasharray:4 3
  style TRADEV fill:transparent,stroke:#94a3b8,stroke-dasharray:4 3
```

**1. Feed.** One WebSocket to Coinbase Advanced Trade carries the heartbeats, market_trades and level2 channels for the streamed Markets, and the ticker channel for all ten ([`src/feed/socket.ts`](src/feed/socket.ts), [docs/coinbase-feed.md](docs/coinbase-feed.md)). The Feed adapter ([`src/feed/feed.ts`](src/feed/feed.ts), [`coinbase.ts`](src/feed/coinbase.ts)) parses each raw message into market events, checks its sequence number and watches for silence; nothing above it knows the exchange's format ([ADR 0003](docs/adr/0003-coinbase-advanced-trade-behind-an-adapter.md)). On start the worker also asks the Exchange REST API for each Market's increments ([`increments.ts`](src/feed/increments.ts)) and pages back 3,000 1m Candles ([`backfill.ts`](src/feed/backfill.ts), [ADR 0006](docs/adr/0006-candles-are-built-from-trades.md)). All of it runs in the worker ([`src/worker.ts`](src/worker.ts), [ADR 0004](docs/adr/0004-the-feed-runs-in-a-web-worker.md)), and each layer imports only the one below ([ADR 0009](docs/adr/0009-four-layers.md)).

**2. Market state.** Market events are applied to a pure market state, with no sockets, timers or DOM ([`src/market/market-state.ts`](src/market/market-state.ts)): the Book of each Market, its recent Trades, Candles for every Interval built from those Trades ([ADR 0006](docs/adr/0006-candles-are-built-from-trades.md)) and the Session stats. Prices and sizes are integer ticks and units from here on ([ADR 0011](docs/adr/0011-prices-are-integer-ticks.md)).

**3. Session.** The Session ([`src/session/session.ts`](src/session/session.ts)) records every event as it arrives into the Recording, the last 5 minutes with a Snapshot of the Books every 10 seconds ([`recording.ts`](src/session/recording.ts), [ADR 0005](docs/adr/0005-a-recording-is-the-event-log.md)). Replay plays the Recording through a second market state with the same code as live, paced by receive time ([ADR 0013](docs/adr/0013-two-clocks.md)), while live keeps running underneath. The Frame updater ([`frame-update.ts`](src/session/frame-update.ts)) remembers what it last sent and diffs whichever state is shown.

**4. Once-per-Frame pull.** The frame loop ([`src/view/frame-loop.ts`](src/view/frame-loop.ts)) is the one `requestAnimationFrame` loop. After each Frame it posts a pull naming the Market and side-panel tab on screen; the worker answers with a Frame update holding only what changed (the top 16 Levels per side, new Trades, appended and forming Candles, stats), or `null` when nothing did ([ADR 0010](docs/adr/0010-the-view-pulls-once-per-frame.md)). A slow or hidden tab gets fewer, larger updates instead of a queue.

**5. Painters and the React shell.** The frame loop hands each update to painters that write straight into canvases and DOM nodes: the chart's two stacked canvases, where only the top one is redrawn every Frame ([`chart.ts`](src/view/chart.ts), [ADR 0012](docs/adr/0012-two-canvas-layers.md)), the Book table that writes only changed cells ([`book-table.ts`](src/view/book-table.ts)), the Trades table ([`trades-table.ts`](src/view/trades-table.ts)), the depth chart ([`depth-chart.ts`](src/view/depth-chart.ts)), the top bar ([`top-bar.ts`](src/view/top-bar.ts)) and the status bar ([`status-bar.ts`](src/view/status-bar.ts)). No live value goes through React ([ADR 0002](docs/adr/0002-painting-happens-outside-react.md)). React renders only the shell, from ui-sdk components and Tailwind ([`App.tsx`](src/view/App.tsx), [ADR 0015](docs/adr/0015-ui-sdk-and-tailwind.md)) and attaches the painters' elements through ref callbacks; the Zustand store holds only what a person chooses, such as Market, Interval, tab and theme, which the frame loop reads each Frame ([`ui-store.ts`](src/view/ui-store.ts), [ADR 0016](docs/adr/0016-zustand-for-ui-state-only.md)). Prices are never announced on their own ([ADR 0014](docs/adr/0014-prices-are-never-announced-automatically.md)).

**6. Paper account.** The Paper account ([`src/market/paper-account.ts`](src/market/paper-account.ts)) is pure, like market state, and the Session applies every live Trade and Book change to it right after market state, so a Stop-loss or Liquidation is checked on every price, not once per Frame. It sits behind the Paper desk ([`src/session/trading.ts`](src/session/trading.ts)), which takes the view's commands, saves the account to IndexedDB and collects what the account did by itself. Both load in the worker's own chunk on the first live Frame or Order; before the account goes live, the desk catches up the time the tab was closed from 1-minute Candles ([`paper-catch-up.ts`](src/market/paper-catch-up.ts), [`trading-candles.ts`](src/feed/trading-candles.ts)). The Frame update carries the account, the ticket's estimate and that news. The view's trading chunk ([`trading.tsx`](src/view/trading.tsx)), loaded lazily after the first live Frame, holds the ticket column, the Positions panel, the toasts and the Position and Order lines on the chart's top canvas; the frame loop paints the account and the estimate into it like any other painter, and sends news to the toasts and the live region. The chart shows every pointer event to the exit drag first ([`exit-drag.ts`](src/view/exit-drag.ts), pure; [`chart-exits.ts`](src/view/chart-exits.ts) keeps its state beside the canvases), and pans only with a press it does not claim; the exits' arithmetic ([`exit-math.ts`](src/market/exit-math.ts)) is the worker's own, so a preview shows the number the worker would. The two trading chunks are kept out of the first load and have a 25 KB target of their own ([ADR 0019](docs/adr/0019-exits-are-dragged-on-the-chart-and-the-budget-is-a-target.md), [ADR 0017](docs/adr/0017-paper-trading-runs-in-the-worker-as-perpetuals.md), [ADR 0015](docs/adr/0015-ui-sdk-and-tailwind.md)).

### When something breaks

```mermaid
flowchart LR
  GAP["Gap<br/>a sequence number skipped"]
  SIL["Silence<br/>5 s without a message"]
  CLOSE["Socket closed"]
  STALE["Every Book Stale<br/>Connection state: stale or reconnecting"]
  WAIT["Backoff<br/>1, 2, 4 … 30 s + jitter<br/>offline after 3 failures in a row"]
  RESUB["Reconnect and subscribe<br/>heartbeats · market_trades · level2"]
  SNAP["Fresh level2 snapshot<br/>per Market"]
  LIVEOK["Book rebuilt, never patched<br/>Connection state: live"]
  DEAD["Worker dead<br/>no answer to a pull in 10 s, or an error"]
  RESTART["Main thread restarts it<br/>new worker, at least 5 s apart<br/>the Recording starts over"]
  PAUSE["Paper account paused<br/>Orders refused · no Fills,<br/>exits or Liquidations"]

  GAP & SIL & CLOSE --> STALE --> WAIT --> RESUB --> SNAP --> LIVEOK
  STALE -.-> PAUSE -.->|resumes| LIVEOK
  DEAD --> RESTART -->|started as restarted| STALE

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  classDef alert fill:#e11d481a,stroke:#e11d48
  class GAP,SIL,CLOSE,DEAD alert
  class STALE,WAIT,RESUB,SNAP feed
  class LIVEOK market
  class RESTART view
  class PAUSE market

  click GAP "https://github.com/marcin-sieradzki/live-market-view/blob/main/docs/adr/0007-a-gap-breaks-the-book.md"
  click SIL "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/feed.ts"
  click CLOSE "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/socket.ts"
  click STALE "https://github.com/marcin-sieradzki/live-market-view/blob/main/docs/adr/0007-a-gap-breaks-the-book.md"
  click WAIT "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/feed.ts"
  click RESUB "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/feed.ts"
  click SNAP "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/market/book.ts"
  click LIVEOK "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/market/market-state.ts"
  click DEAD "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/frame-loop.ts"
  click RESTART "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/frame-loop.ts"
  click PAUSE "https://github.com/marcin-sieradzki/live-market-view/blob/main/docs/adr/0017-paper-trading-runs-in-the-worker-as-perpetuals.md"
```

**7. Gap, Stale and recovery.** A skipped sequence number (a Gap), 5 s without any message, or a closed socket makes every Book Stale: it may be wrong, so the view greys it out and says so. The adapter drops the connection, waits 1, 2, 4 … up to 30 s plus jitter (offline after 3 failures in a row, still trying), reconnects and subscribes again; the fresh level2 snapshot rebuilds each Book, which is never patched ([`feed.ts`](src/feed/feed.ts), [ADR 0007](docs/adr/0007-a-gap-breaks-the-book.md)). The Paper account pauses with a Stale Book: Orders on it are refused, and nothing fills, triggers or liquidates until it is rebuilt. If the worker itself stops answering pulls for 10 s, or throws, the frame loop terminates it and starts a new one, at least 5 s apart; the new worker starts with every Book Stale, and the Recording starts over with it.

### Recording and Replay

```mermaid
flowchart LR
  subgraph WK["Web Worker · session · ADR 0005"]
    EV["Market events<br/>from the Feed adapter"]
    REC["Recording<br/>last 5 min, by receive time<br/>+ a Snapshot every 10 s"]
    REPLAY["Replay<br/>nearest Snapshot, then events<br/>up to the Playhead · ADR 0013"]
    FU["Frame updater<br/>same Frame updates as live"]
  end
  subgraph MT["Main thread"]
    TRANSPORT["Transport bar<br/>play · pause · 1x 5x 20x<br/>seek · step · Back to live"]
    FILES["Export · Load buttons"]
    LOOP["Frame loop"]
  end
  FILE[("Recording file<br/>.lmvr · header + gzipped columns")]

  EV --> REC -->|seek| REPLAY --> FU ==> LOOP
  TRANSPORT -->|replay commands| REPLAY
  FILES -->|export| REC
  REC -->|bytes| FILE
  FILE -->|load| REPLAY

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  classDef alert fill:#e11d481a,stroke:#e11d48
  class EV feed
  class REC,REPLAY,FU session
  class TRANSPORT,FILES,LOOP view
  class FILE ext

  click EV "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/feed.ts"
  click REC "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/recording.ts"
  click REPLAY "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/session.ts"
  click FU "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/frame-update.ts"
  click TRANSPORT "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/TransportBar.tsx"
  click FILES "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/RecordingFiles.tsx"
  click LOOP "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/frame-loop.ts"
  click FILE "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/recording-file.ts"
  style WK fill:#64748b0d,stroke:#94a3b8
  style MT fill:#64748b0d,stroke:#94a3b8
```

**8. Recording files.** The transport bar ([`TransportBar.tsx`](src/view/TransportBar.tsx)) sends replay commands to the Session: play, pause, 1x, 5x or 20x, seek, step and Back to live. A seek starts from the nearest Snapshot and plays the events up to the Playhead. Export saves the Recording as a `.lmvr` file, a small header and gzipped typed arrays, listing its Markets (file version 2; a version 1 file reads as BTC-USD and ETH-USD) ([`recording-file.ts`](src/session/recording-file.ts)); Load replays one with the same transport bar until Back to live ([`RecordingFiles.tsx`](src/view/RecordingFiles.tsx), [ADR 0005](docs/adr/0005-a-recording-is-the-event-log.md)).

### Stress mode

```mermaid
flowchart LR
  BAR["Stress bar<br/>load x1 · x10 · x50<br/>Paint · Chart · Book · Parse"]
  SRC[("Recording<br/>?recording= file, a loaded file<br/>or the fixture minute")]
  subgraph WK["Web Worker"]
    SFEED["Stress Feed<br/>raw Coinbase text, looping<br/>at the load's rate"]
    WADAPT["Feed adapter<br/>Parse: worker"]
    SESS["Session<br/>market state · Frame updater"]
  end
  subgraph MT["Main thread"]
    MADAPT["Feed adapter<br/>Parse: main"]
    LOOP["Frame loop"]
    CHART["Chart<br/>Chart: layers or whole"]
    BOOK["Book table<br/>Book: changed or every cell"]
  end

  SRC --> SFEED
  BAR -->|settings| SFEED
  SFEED --> WADAPT -->|market events| SESS
  SFEED -.->|raw text| MADAPT -.->|market events| SESS
  SESS ==>|"Paint: frame · pulled once per Frame"| LOOP
  SESS -.->|"Paint: message · pushed per message"| LOOP
  LOOP --> CHART & BOOK

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  classDef alert fill:#e11d481a,stroke:#e11d48
  class SRC ext
  class SFEED,WADAPT,MADAPT feed
  class SESS session
  class BAR,LOOP,CHART,BOOK view

  click BAR "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/StressBar.tsx"
  click SRC "https://github.com/marcin-sieradzki/live-market-view/blob/main/docs/adr/0008-measurements-come-from-a-replayed-recording.md"
  click SFEED "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/feed/stress-feed.ts"
  click WADAPT "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/stress/stress-worker.ts"
  click MADAPT "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/stress/stress-main-thread.ts"
  click SESS "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/session/stress.ts"
  click LOOP "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/frame-loop.ts"
  click CHART "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/chart.ts"
  click BOOK "https://github.com/marcin-sieradzki/live-market-view/blob/main/src/view/book-table.ts"
  style WK fill:#64748b0d,stroke:#94a3b8
  style MT fill:#64748b0d,stroke:#94a3b8
```

**9. Stress mode** (`?stress=1`, [ADR 0008](docs/adr/0008-measurements-come-from-a-replayed-recording.md)). The Stress Feed ([`stress-feed.ts`](src/feed/stress-feed.ts)) plays a Recording as raw Coinbase text at x1, x10 or x50 its message rate, looping, through the same adapter, Session and painters as live. Each of the Stress bar's switches ([`StressBar.tsx`](src/view/StressBar.tsx)) puts one change back to its "before": Parse runs the adapter on the main thread ([`stress-main-thread.ts`](src/stress/stress-main-thread.ts)), Paint has the worker push an update after every message, Chart redraws the whole chart every Frame and Book rewrites every cell. The numbers are under [Measurements](#measurements).

## Design

The chosen design (direction D, "Pro", 2026-12-02), with its layout, colour tokens, type, motion and accessibility notes, is in Marcin's home repo: [`designs/live-market-view`](https://github.com/marcin-sieradzki/home-repo/tree/main/designs/live-market-view).

## How it is built

The decisions behind the architecture, and why they were made, are in [`docs/adr`](docs/adr). The words used for the domain are in [`GLOSSARY.md`](GLOSSARY.md).

## Analytics

The site uses [Vercel Web Analytics](https://vercel.com/docs/analytics) for page views only: no cookies, no custom events, and nothing about trades or Positions. It is left out of fixture and Stress runs (`?feed=fixture`, `?stress=1`), which tests and measurements use. In `npm run dev` it loads Vercel's debug script, which logs to the console and records nothing.

## Running it

Node 22.

- `npm run dev`: the app on the live Coinbase Feed. Add `?feed=fixture` to play the recorded minute in `fixtures/coinbase-60s.ndjson` instead (no network; regenerate it with `npm run fixture`).
- `npm run check`: types, lint (including the layer rule of ADR 0009), format and unit tests.
- `npm run build && npm run budget`: the static build, measured against the 150 KB gzipped first-load target and the 25 KB trading-chunk target. Going over is a warning, not a failure ([ADR 0019](docs/adr/0019-exits-are-dragged-on-the-chart-and-the-budget-is-a-target.md)).
- `npm run a11y`: builds, then runs axe in both themes on each side tab, the Market picker and a Stale Book (`scripts/a11y.mjs`); it needs Playwright's Chromium, so it is not part of `npm run check`.
- `npm run journey:markets`: builds, then walks the Market tabs and picker in a browser (`scripts/markets-journey.mjs`): opening by click and by `/`, search, stars, the cap of 4, a Stop-loss toast with Show in a Market off screen, and the phone layout. Like `npm run journey`, it runs on Marcin's computer.
- `npm run journey:exits`: builds, then walks the exits on the chart in a browser (`scripts/exits-journey.mjs`): a Stop-loss pulled out of its chip and saved from the card, the amber case and Esc, a Stop-loss dragged to Breakeven and checked on the Positions tab, and on a phone exits in %, the long press and the sheet. It runs on Marcin's computer too.

Code sits in four layers under `src/`: `feed` (the Coinbase adapter), `market` (pure market state), `session` and `view`; `src/worker.ts` runs the first three in a Web Worker.

## Measurements

Every number here comes from Stress mode (ADR 0008): the same Recording played through the real pipeline (adapter, market state, Frame update, painters) at x1, x10 and x50 its message rate, so a before and an after see exactly the same load.

### Stress mode

Open the app with `?stress=1`. A Stress bar under the chart sets the load and four switches, each between the "before" and the "after" of one change; the after is how the app always runs, and each switch changes only its own thing:

| Switch | Before                                                                                                                                     | After (the app)                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Paint  | The worker pushes a Frame update after every Feed message and the main thread paints on each one                                           | The main thread pulls once per Frame and paints in the animation-frame loop (ADRs 0002, 0010) |
| Chart  | The base canvas (grid, every visible Candle, volume, axes) is redrawn every Frame                                                          | Only the top canvas is redrawn every Frame; the base when its data or view changes (ADR 0012) |
| Book   | Every cell's text, depth bar and flash variable is written on each paint                                                                   | Only cells whose value changed are written (ADR 0002)                                         |
| Parse  | Each raw message goes to the main thread as a socket would deliver it; the same adapter parses it there and sends the events to the worker | The worker parses (ADR 0004)                                                                  |

The Recording played is the Recording file named by `?recording=/run.lmvr` (a file exported from the app, on this site), or one loaded with the app's load button while in Stress mode; without one it is the fixture minute (`fixtures/coinbase-60s.ndjson`), recorded in-process through the real adapter when Stress mode starts. Each Feed message is written back as Coinbase text, so parsing is real work, and the Recording loops: every pass starts with its Book snapshots, raises trade ids and moves exchange time on by the Recording's length. Settings can be named in the address too: `?stress=1&load=50&paint=message`.

### Method

`scripts/stress-frames.mjs` builds on Playwright: desktop Chrome at 1440x900 with the CPU slowed 4x (CDP `Emulation.setCPUThrottlingRate`), the built app on `?stress=1`. For each load it opens a fresh page per row (every switch on its after, then each switch alone on its before), waits 3 s, then records `requestAnimationFrame` deltas for 10 s and counts long animation frames. p50, p95 and p99 are of those frame deltas; script per Frame and messages per second come from the status bar's own metrics.

To measure: `npx playwright install chromium` once, then `npm run build && npm run perf:stress`. `THROTTLE`, `MEASURE_SECONDS`, `WARMUP_SECONDS`, `LOADS` (`1,10,50`) and `RECORDING` (a Recording file's path, served from `dist/`) change the run.

`scripts/perf-hill.mjs` compares builds head to head: `DISTS=dist-before,dist-after npm run perf:hill` serves each built copy and alternates fresh pages between them (`SAMPLES`, 5 each), so both see the same machine. Its number is main-thread busy time per second (CDP `Performance.getMetrics` TaskDuration: script, style, layout, paint and commit) at `?stress=1&load=10` with the Book open, CPU unthrottled (`THROTTLE`, 1) so the page keeps 60 fps and the number moves; at 4x the main thread is saturated and only FPS shows a change.

### UI performance pass (December 2026)

Five rounds of hill climbing on that number, each one change kept only if it beat the build before it head to head. Cloud sandbox, headless Chromium with software rendering, medians of 5 samples:

| Round | Change                                                                                                                                                                                  | Before ms/s | After ms/s | Result              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ---------- | ------------------- |
| 1     | Live text written into the existing text node (`src/view/set-text.ts`) instead of replacing it; a new node re-checked every ui-sdk `:has()` rule up to the root on each Book cell write | 512         | 439        | Kept, -14%          |
| 2     | `--depth`, `--flash` and `--tint` registered with `@property` as non-inherited numbers                                                                                                  | 448         | 499        | Reverted, +11%      |
| 3     | Depth bars are empty elements scaled from the right edge, so a write restyles one bar, not the row and its cells                                                                        | 444         | 385        | Kept, -13%          |
| 4     | One stacking context for the table instead of one per row                                                                                                                               | 346         | 345        | Reverted, no change |
| 5     | `will-change: transform` on the depth bars                                                                                                                                              | 376         | 377        | Reverted, no change |

Head to head at the end (7 samples each): 470 to 375 ms/s, -20%; style and layout 200 to 116 ms/s, -42%. With the CPU slowed 4x: 25 to 34.5 FPS. Pixels: the Book's bars match to within one level of colour inside a bar and one device pixel of anti-aliasing at a bar's ends. What is left is mostly whole-page layout on every Frame (Book, top bar and status bar text all dirty the root) and canvas commits.

### Findings

From one short pass in a sandbox (4x throttled, software rendering, 3 s a row), so these are directions, not numbers:

- **Painting per message is by far the worst.** From x10 on, a paint per message took most of each Frame's script time, frames stretched to well over 100 ms, and the main thread painted only a fraction of the messages the worker pushed: the pushed updates queue, so the shown market falls further behind the longer it runs. Pulling once per Frame folds many messages into one paint and nothing queues (ADR 0010).
- **Redrawing the whole chart every Frame** cost the most of the other three at every load: the base canvas (about 110 Candles in view, grid, volume, axes) redrawn each Frame instead of only when a Candle closes or the view moves (ADR 0012).
- **Parsing on the main thread** grew script per Frame with the load (about twice the after at x50) and gave the longest p99 there: parse work lands between Frames in bursts.
- **Writing every Book cell** cost little script time at these loads; its cost is style and layout work after each write, which shows in p95 and p99 more than in script time.

### Bundle size

`npm run build && npm run budget`: 147.0 KB gzipped of the 150 KB budget (the app 137.1 KB, the worker 9.9 KB). Stress mode loads only with `?stress=1`, in its own chunks that the budget lists but does not count: 4.6 KB (the Stress bar 1.2 KB, the main-thread parser 1.4 KB, the Stress player in the worker 2.0 KB). Stress mode added 0.9 KB to the app (the switches the frame loop reads) and 0.6 KB to the worker (routing its messages).

Paper trading (2026-12-03, after its code review): the first load is 149.9 KB (the app 138.8 KB, the worker 11.1 KB). The trading code loads after the first live Frame or Order, in chunks that share a 25 KB cap of their own: 24.9 KB (the view's trading UI 17.3 KB, the Paper account in the worker 7.2 KB, the catch-up Candle fetcher 0.4 KB). The phone's ticket sheet is a native `<dialog>` because ui-sdk's Drawer or Dialog would not fit in that cap.

Markets (2026-12-04, spec #33): the first load is 150.0 KB (the app 137.6 KB, the worker 12.4 KB), right at the budget. The bytes came from tailwind-merge built with only the class groups the app uses (about 7 KB raw), Vite's modulepreload polyfill left out, and the Market names, 24h volume and 1-hour lines kept in the picker's chunk. The Market picker loads on its first open in chunks with a 36 KB cap of their own: 33.9 KB (the picker 20.7 KB and ui-sdk's Dialog part 13.2 KB). ui-sdk's Command would have been the natural search list, but it alone is 12 KB, so the rows are buttons with a search field above them. The trading chunks are at 24.8 KB of their 25 KB; the picker's 1-hour Candles come from the trading chunk's Candle fetcher rather than a second one.

Exits on the chart (2026-12-05, spec #45): the budgets became targets ([ADR 0019](docs/adr/0019-exits-are-dragged-on-the-chart-and-the-budget-is-a-target.md)), and `npm run budget` warns instead of failing. The first load is 150.5 KB, 0.5 KB over its 150 KB target (the app 138.1 KB, the worker 12.4 KB): the chart's hand-off of pointer events to the exit drag and the kept exit unit. The trading chunks are 30.1 KB, 5.1 KB over their 25 KB target (the view's trading UI 22.2 KB, the Paper account in the worker 7.4 KB, the Candle fetcher 0.5 KB): the exit drag, the edit card, the units and their arithmetic. Both are debt to work down. The edit card is a small form over the chart and, on a phone, a native `<dialog>`, as the ticket sheet is, rather than ui-sdk's Popover or Drawer.

Web Analytics (2026-12-05): `@vercel/analytics` adds 0.8 KB to the first load, now 151.3 KB, 1.3 KB over its 150 KB target (the app 138.5 KB, the worker 12.4 KB, the bundler's runtime 0.4 KB). The trading and picker chunks are unchanged.
