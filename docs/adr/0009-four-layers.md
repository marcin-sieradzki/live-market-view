# Four layers, each importing only the one below

1. **Feed adapter**: the Coinbase socket and REST calls, turned into plain market events (ADR 0003).
2. **Market state**: the book, trades and candles; pure code with no I/O, tested directly.
3. **Session**: records live events or replays a Recording, with one clock for both (ADR 0005).
4. **View**: the animation-frame loop, the canvas and table painters, and the React shell (ADR 0002).

Feed adapter, market state and session run in the worker (ADR 0004); the view runs on the main thread. Market state never imports a socket, a timer or the DOM, which is what makes it testable from a Recording and identical in live and replay. Candle and trade buffers are fixed-size ring buffers, so memory stays flat however long the page stays open, and painting reads only the latest state, so a hidden tab that gets no frames builds no queue.

The wiring that connects the layers (the worker's entry point) sits outside the four and may import all of them.
