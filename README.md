# Live market view

A live crypto market view, built to measure and show rendering performance in a trading UI:

- a candlestick chart drawn by hand on canvas, with no chart library: pan, zoom, crosshair and volume, smooth with thousands of candles;
- a live order book that updates many times a second, batched per animation frame;
- replay: record a session, then play it back at 1x, 5x and 20x with a scrubber;
- a performance panel with FPS, frame time and messages per second.

Data comes from Coinbase Advanced Trade's public WebSocket (no account needed). Dark and light themes, WCAG 2.2 AA.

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
  end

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

  classDef ext fill:#64748b1a,stroke:#64748b,stroke-dasharray:4 3
  classDef feed fill:#d977061f,stroke:#d97706
  classDef market fill:#0596691f,stroke:#059669
  classDef session fill:#3b82f61f,stroke:#3b82f6
  classDef view fill:#8b5cf61f,stroke:#8b5cf6
  classDef alert fill:#e11d481a,stroke:#e11d48
  class WS,REST ext
  class ADAPT,BACK feed
  class LIVE market
  class REC,REPLAY,FU session
  class LOOP,CHART,BOOK,TRADES,DEPTH,TOPBAR,STATUS,SHELL,STORE view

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
  style CB fill:#64748b0d,stroke:#64748b,stroke-dasharray:4 3
  style WK fill:#64748b0d,stroke:#94a3b8
  style MT fill:#64748b0d,stroke:#94a3b8
  style FEEDL fill:transparent,stroke:#d97706
  style MARKETL fill:transparent,stroke:#059669
  style SESSIONL fill:transparent,stroke:#3b82f6
  style PAINTERS fill:transparent,stroke:#8b5cf6
```

**1. Feed.** One WebSocket to Coinbase Advanced Trade carries the heartbeats, market_trades and level2 channels for both Markets ([`src/feed/socket.ts`](src/feed/socket.ts), [docs/coinbase-feed.md](docs/coinbase-feed.md)). The Feed adapter ([`src/feed/feed.ts`](src/feed/feed.ts), [`coinbase.ts`](src/feed/coinbase.ts)) parses each raw message into market events, checks its sequence number and watches for silence; nothing above it knows the exchange's format ([ADR 0003](docs/adr/0003-coinbase-advanced-trade-behind-an-adapter.md)). On start the worker also asks the Exchange REST API for each Market's increments ([`increments.ts`](src/feed/increments.ts)) and pages back 3,000 1m Candles ([`backfill.ts`](src/feed/backfill.ts), [ADR 0006](docs/adr/0006-candles-are-built-from-trades.md)). All of it runs in the worker ([`src/worker.ts`](src/worker.ts), [ADR 0004](docs/adr/0004-the-feed-runs-in-a-web-worker.md)), and each layer imports only the one below ([ADR 0009](docs/adr/0009-four-layers.md)).

**2. Market state.** Market events are applied to a pure market state, with no sockets, timers or DOM ([`src/market/market-state.ts`](src/market/market-state.ts)): the Book of each Market, its recent Trades, Candles for every Interval built from those Trades ([ADR 0006](docs/adr/0006-candles-are-built-from-trades.md)) and the Session stats. Prices and sizes are integer ticks and units from here on ([ADR 0011](docs/adr/0011-prices-are-integer-ticks.md)).

**3. Session.** The Session ([`src/session/session.ts`](src/session/session.ts)) records every event as it arrives into the Recording, the last 5 minutes with a Snapshot of the Books every 10 seconds ([`recording.ts`](src/session/recording.ts), [ADR 0005](docs/adr/0005-a-recording-is-the-event-log.md)). Replay plays the Recording through a second market state with the same code as live, paced by receive time ([ADR 0013](docs/adr/0013-two-clocks.md)), while live keeps running underneath. The Frame updater ([`frame-update.ts`](src/session/frame-update.ts)) remembers what it last sent and diffs whichever state is shown.

**4. Once-per-Frame pull.** The frame loop ([`src/view/frame-loop.ts`](src/view/frame-loop.ts)) is the one `requestAnimationFrame` loop. After each Frame it posts a pull naming the Market and side-panel tab on screen; the worker answers with a Frame update holding only what changed (the top 16 Levels per side, new Trades, appended and forming Candles, stats), or `null` when nothing did ([ADR 0010](docs/adr/0010-the-view-pulls-once-per-frame.md)). A slow or hidden tab gets fewer, larger updates instead of a queue.

**5. Painters and the React shell.** The frame loop hands each update to painters that write straight into canvases and DOM nodes: the chart's two stacked canvases, where only the top one is redrawn every Frame ([`chart.ts`](src/view/chart.ts), [ADR 0012](docs/adr/0012-two-canvas-layers.md)), the Book table that writes only changed cells ([`book-table.ts`](src/view/book-table.ts)), the Trades table ([`trades-table.ts`](src/view/trades-table.ts)), the depth chart ([`depth-chart.ts`](src/view/depth-chart.ts)), the top bar ([`top-bar.ts`](src/view/top-bar.ts)) and the status bar ([`status-bar.ts`](src/view/status-bar.ts)). No live value goes through React ([ADR 0002](docs/adr/0002-painting-happens-outside-react.md)). React renders only the shell, from ui-sdk components and Tailwind ([`App.tsx`](src/view/App.tsx), [ADR 0015](docs/adr/0015-ui-sdk-and-tailwind.md)) and attaches the painters' elements through ref callbacks; the Zustand store holds only what a person chooses, such as Market, Interval, tab and theme, which the frame loop reads each Frame ([`ui-store.ts`](src/view/ui-store.ts), [ADR 0016](docs/adr/0016-zustand-for-ui-state-only.md)). Prices are never announced on their own ([ADR 0014](docs/adr/0014-prices-are-never-announced-automatically.md)).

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

  GAP & SIL & CLOSE --> STALE --> WAIT --> RESUB --> SNAP --> LIVEOK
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
```

**6. Gap, Stale and recovery.** A skipped sequence number (a Gap), 5 s without any message, or a closed socket makes every Book Stale: it may be wrong, so the view greys it out and says so. The adapter drops the connection, waits 1, 2, 4 … up to 30 s plus jitter (offline after 3 failures in a row, still trying), reconnects and subscribes again; the fresh level2 snapshot rebuilds each Book, which is never patched ([`feed.ts`](src/feed/feed.ts), [ADR 0007](docs/adr/0007-a-gap-breaks-the-book.md)). If the worker itself stops answering pulls for 10 s, or throws, the frame loop terminates it and starts a new one, at least 5 s apart; the new worker starts with every Book Stale, and the Recording starts over with it.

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

**7. Recording files.** The transport bar ([`TransportBar.tsx`](src/view/TransportBar.tsx)) sends replay commands to the Session: play, pause, 1x, 5x or 20x, seek, step and Back to live. A seek starts from the nearest Snapshot and plays the events up to the Playhead. Export saves the Recording as a `.lmvr` file, a small header and gzipped typed arrays ([`recording-file.ts`](src/session/recording-file.ts)); Load replays one with the same transport bar until Back to live ([`RecordingFiles.tsx`](src/view/RecordingFiles.tsx), [ADR 0005](docs/adr/0005-a-recording-is-the-event-log.md)).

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

**8. Stress mode** (`?stress=1`, [ADR 0008](docs/adr/0008-measurements-come-from-a-replayed-recording.md)). The Stress Feed ([`stress-feed.ts`](src/feed/stress-feed.ts)) plays a Recording as raw Coinbase text at x1, x10 or x50 its message rate, looping, through the same adapter, Session and painters as live. Each of the Stress bar's switches ([`StressBar.tsx`](src/view/StressBar.tsx)) puts one change back to its "before": Parse runs the adapter on the main thread ([`stress-main-thread.ts`](src/stress/stress-main-thread.ts)), Paint has the worker push an update after every message, Chart redraws the whole chart every Frame and Book rewrites every cell. The numbers are under [Measurements](#measurements).

## Design

The chosen design (direction D, "Pro", 2026-12-02), with its layout, colour tokens, type, motion and accessibility notes, is in Marcin's home repo: [`designs/live-market-view`](https://github.com/marcin-sieradzki/home-repo/tree/main/designs/live-market-view).

## How it is built

The decisions behind the architecture, and why they were made, are in [`docs/adr`](docs/adr). The words used for the domain are in [`GLOSSARY.md`](GLOSSARY.md).

## Running it

Node 22.

- `npm run dev`: the app on the live Coinbase Feed. Add `?feed=fixture` to play the recorded minute in `fixtures/coinbase-60s.ndjson` instead (no network; regenerate it with `npm run fixture`).
- `npm run check`: types, lint (including the layer rule of ADR 0009), format and unit tests.
- `npm run build && npm run budget`: the static build, and the 150 KB gzipped JavaScript budget.
- `npm run a11y`: builds, then runs axe in both themes on each side tab and a Stale Book (`scripts/a11y.mjs`); it needs Playwright's Chromium, so it is not part of `npm run check`.

Code sits in four layers under `src/`: `feed` (the Coinbase adapter), `market` (pure market state), `session` and `view`; `src/worker.ts` runs the first three in a Web Worker.

## Phone

Below the `md` breakpoint (768 px) the page scrolls: the top bar and the chart toolbar wrap, the chart sits above the side panel, and the status bar stays at the bottom of the screen. One finger pans the chart and two fingers pinch-zoom it around their midpoint; nothing scrolls sideways at 360 px.

Frame times in Playwright's Pixel 7 emulation with the CPU slowed 6x, on the recorded Feed, 15 s for each row:

| While          | FPS                            | Frame p50 | Frame p95 | Longest | Frames over 25 ms | Script per Frame |
| -------------- | ------------------------------ | --------- | --------- | ------- | ----------------- | ---------------- |
| At Latest      | to be measured on Marcin's Mac |           |           |         |                   |                  |
| One-finger pan | to be measured on Marcin's Mac |           |           |         |                   |                  |
| Pinch          | to be measured on Marcin's Mac |           |           |         |                   |                  |

To measure them: `npx playwright install chromium` once, then `npm run build && npm run perf:phone` (`scripts/phone-frames.mjs`; it serves `dist/` itself and prints this table). `THROTTLE` and `MEASURE_SECONDS` change the slowdown and the time per row.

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

### Results

Frame times on Marcin's Mac, Chrome, CPU 4x slower, the fixture minute:

| Load | Switch on its "before"   | FPS                            | p50 ms | p95 ms | p99 ms | Long frames | Script per Frame ms | Messages/s |
| ---- | ------------------------ | ------------------------------ | ------ | ------ | ------ | ----------- | ------------------- | ---------- |
| x1   | All after                | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x1   | Paint per message        | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x1   | Whole chart every Frame  | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x1   | Every Book cell          | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x1   | Parse on the main thread | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x10  | All after                | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x10  | Paint per message        | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x10  | Whole chart every Frame  | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x10  | Every Book cell          | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x10  | Parse on the main thread | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x50  | All after                | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x50  | Paint per message        | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x50  | Whole chart every Frame  | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x50  | Every Book cell          | to be measured on Marcin's Mac |        |        |        |             |                     |            |
| x50  | Parse on the main thread | to be measured on Marcin's Mac |        |        |        |             |                     |            |

### Findings

From one short pass in the cloud sandbox (4x throttled, software rendering, 3 s a row); its numbers are not comparable with a Mac and are left out of the table on purpose. To be confirmed by the Mac run above:

- **Painting per message is by far the worst.** From x10 on, a paint per message took most of each Frame's script time, frames stretched to well over 100 ms, and the main thread painted only a fraction of the messages the worker pushed: the pushed updates queue, so the shown market falls further behind the longer it runs. Pulling once per Frame folds many messages into one paint and nothing queues (ADR 0010).
- **Redrawing the whole chart every Frame** cost the most of the other three at every load: the base canvas (about 110 Candles in view, grid, volume, axes) redrawn each Frame instead of only when a Candle closes or the view moves (ADR 0012).
- **Parsing on the main thread** grew script per Frame with the load (about twice the after at x50) and gave the longest p99 there: parse work lands between Frames in bursts.
- **Writing every Book cell** cost little script time at these loads; its cost is style and layout work after each write, which the Mac run's p95 and p99 will show more clearly than the sandbox could.

### Bundle size

`npm run build && npm run budget`: 147.0 KB gzipped of the 150 KB budget (the app 137.1 KB, the worker 9.9 KB). Stress mode loads only with `?stress=1`, in its own chunks that the budget lists but does not count: 4.6 KB (the Stress bar 1.2 KB, the main-thread parser 1.4 KB, the Stress player in the worker 2.0 KB). Stress mode added 0.9 KB to the app (the switches the frame loop reads) and 0.6 KB to the worker (routing its messages).
