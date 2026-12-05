# Live market view

A live view of one crypto market at a time, chosen from a short list of Markets: its order book, its trades and its candles, which can be recorded and replayed.

## Language

### Market

**Market**:
One trading pair on the exchange, such as BTC-USD.
_Avoid_: symbol, product, pair (in code and docs)

**Open Market**:
A Market with a tab, whose Book and Trades stream in full and go into the Recording.
_Avoid_: active market, subscribed market

**Held Market**:
A Market where the Paper account has a Position or a resting Order; it streams in full even with its tab closed.
_Avoid_: watched market

**Market picker**:
The searchable list of every Market on offer, with its price and 24h change, from which a Market is opened.
_Avoid_: watchlist, symbol search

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

### Paper trading

**Paper account**:
A pretend trading account that starts with $10,000 of fake USD and trades against the live Market.
_Avoid_: demo account, wallet, portfolio

**Order**:
An instruction to buy or sell placed on the Paper account: a market Order fills at once against the Book, a limit Order waits for its price.
_Avoid_: trade (a Trade is the exchange's print), bet

**Fill**:
An Order (or part of one) executing at a price, against the Book or against a Trade that prints through a limit price.
_Avoid_: execution, match

**Position**:
What the Paper account holds in one Market: long (gains when the price rises) or short (gains when it falls), with a size, an entry price, leverage and a liquidation price.
_Avoid_: bet, holding

**Take-profit** / **Stop-loss**:
Prices set on a Position that close it when the Market reaches them, to lock in a gain or cap a loss.
_Avoid_: TP/SL in prose, target

**Mid price**:
Halfway between the best bid and the best ask; what open Positions are valued at.
_Avoid_: mark price (venues compute that differently)

**Breakeven**:
The price at which closing a Position nets $0 after the fees to open and close it.
_Avoid_: entry (the entry price is before fees)

**Margin**:
The part of the balance set aside for one Position: its size times its entry price, divided by its leverage.
_Avoid_: collateral

**Liquidation**:
Closing a Position by force when its loss has used up nearly all of its Margin.

**P&L**:
Profit and loss in USD: unrealised while a Position is open, realised once it closes, after fees.
_Avoid_: PnL, return (return is P&L as a share of the starting balance)
