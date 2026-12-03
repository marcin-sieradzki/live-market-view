# Live market view

A live view of one crypto market at a time: its order book, its trades and its candles, which can be recorded and replayed.

## Language

### Market

**Market**:
One trading pair on the exchange, such as BTC-USD.
_Avoid_: symbol, product, pair (in code and docs)

**Book**:
The resting orders of a Market, as price Levels on the bid side and the ask side.
_Avoid_: order book (fine in the UI), depth (that is the chart)

**Level**:
One price on one side of the Book, with the total size resting at it.
_Avoid_: row, order

**Spread**:
The gap between the best ask and the best bid.

**Trade**:
One match on the exchange: price, size, side and time.
_Avoid_: fill, tick

**Candle**:
Open, high, low, close and volume of the Trades in one Interval.
_Avoid_: bar, kline

**Session stats**:
Open, high, low and volume of a Market's Trades since the Session began, shown in the top bar.

**Interval**:
The length of time one Candle covers: 1s, 5s, 30s or 1m.
_Avoid_: timeframe, resolution

### Feed and connection

**Feed**:
The stream of market events from the exchange.

**Gap**:
A missing message in the Feed, detected by its sequence number. A Gap makes the Book Stale.

**Stale**:
The state of a Book that may be wrong because of a Gap or a lost connection, until it is rebuilt from a fresh snapshot.

**Connection state**:
Connecting, live, stale, reconnecting or offline, as shown in the top bar.

### Recording and replay

**Session**:
The span of time since the page opened, during which live events are recorded.

**Recording**:
The events of a Session as they arrived, with their receive times, plus periodic Snapshots.
_Avoid_: capture, log, tape

**Snapshot**:
A saved copy of the Book at one moment of a Recording, used as the starting point when seeking.
_Avoid_: keyframe, checkpoint

**Replay**:
Playing a Recording back through the same code as live, at 1x, 5x or 20x.
_Avoid_: playback mode, history mode

**Playhead**:
The moment of the Recording that Replay is showing.

### Measuring

**Frame**:
One run of the animation-frame loop that paints the view.

**Stress mode**:
Replaying a Recording at a multiple (x1, x10, x50) of its message rate, to measure under a fixed load.
