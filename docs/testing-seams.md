# Testing seams

Tests cut in at these seams only. Each is fed from saved data, so no test calls Coinbase (ADR 0008).

1. **Feed adapter**: saved raw Coinbase messages and the wanted set of streamed Markets in, market and ticker events and the subscribe and unsubscribe messages sent out. Catches parsing, integer prices (ADR 0011), sequence Gaps and reconnect decisions (ADR 0007); the socket and timers are passed in as fakes.
2. **Market state**: market events in, Book, Trades and Candles out. Catches Book upkeep, Candle building across Intervals and clocks (ADRs 0006, 0013). Pure, so tests call it directly.
3. **Session**: a saved Recording in, the market state at any Playhead out. Catches recording, Snapshots, seeking and speed (ADR 0005), and that Replay equals live for the same events.
4. **Frame update**: two market states in, the change the worker sends for one Frame out (ADR 0010). Catches what reaches the main thread and that nothing queues.

5. **Frame metrics**: frame timestamps, script times and message counts in, the status-bar numbers out (FPS, frame time, messages per second and per paint). Catches the measuring itself, which the README's numbers rest on.

6. **Chart view**: the oldest and newest Candle, the plot width and pan or zoom input in, the visible range out. Catches zoom around a point, clamping and following Latest.

7. **Paper account**: market events, Order commands and a clock in; balance, Positions, Orders, history, stats and announcements out (ADR 0017). Catches Book walking, trade-through limit fills, netting, margin, Take-profit, Stop-loss, Liquidation, fees, the Stale pause and catch-up from Candles. Pure, so tests call it directly.

8. **Open Markets**: the open tabs, their last-used times, the Held Markets and an open or close action in; the new tabs and the set of streamed Markets out (ADR 0018). Catches the cap of 4 tabs, closing the least recently used tab that is not Held, the last tab that can't close and the first-visit default. Pure, so tests call it directly.

Painters and the React shell are checked by Playwright journeys on Marcin's computer, not by unit tests: a unit test of canvas calls would test the implementation, not what the person sees.

9. **Exit drag**: the Take-profit and Stop-loss lines with their prices, the price-to-pixel scale, the pointer kind and pointer events in; the grabbed line, the tick-snapped preview price, whether it is valid and the edit card's open, save or cancel out (ADR 0019). Catches hit areas (24 px mouse, 44 px touch, nearest wins), click versus drag, long press on touch, the amber cases and Esc. Pure, so tests call it directly.
