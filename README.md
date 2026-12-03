# Live market view

A live crypto market view, built to measure and show rendering performance in a trading UI:

- a candlestick chart drawn by hand on canvas, with no chart library: pan, zoom, crosshair and volume, smooth with thousands of candles;
- a live order book that updates many times a second, batched per animation frame;
- replay: record a session, then play it back at 1x, 5x and 20x with a scrubber;
- a performance panel with FPS, frame time and messages per second.

Data comes from Coinbase Advanced Trade's public WebSocket (no account needed). Dark and light themes, WCAG 2.2 AA.

## Design

The chosen design (direction D, "Pro", 2026-12-02), with its layout, colour tokens, type, motion and accessibility notes, is in Marcin's home repo: [`designs/live-market-view`](https://github.com/marcin-sieradzki/home-repo/tree/main/designs/live-market-view).

## How it is built

The decisions behind the architecture, and why they were made, are in [`docs/adr`](docs/adr). The words used for the domain are in [`GLOSSARY.md`](GLOSSARY.md).

## Running it

Node 22.

- `npm run dev`: the app on the live Coinbase Feed. Add `?feed=fixture` to play the recorded minute in `fixtures/coinbase-60s.ndjson` instead (no network; regenerate it with `npm run fixture`).
- `npm run check`: types, lint (including the layer rule of ADR 0009), format and unit tests.
- `npm run build && npm run budget`: the static build, and the 150 KB gzipped JavaScript budget.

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
