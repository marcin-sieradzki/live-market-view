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

What was measured, what was slow, what was fixed, with before and after numbers: to come.
