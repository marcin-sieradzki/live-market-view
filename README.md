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

## Measurements

What was measured, what was slow, what was fixed, with before and after numbers: to come.
