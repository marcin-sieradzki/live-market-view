# Paper trading runs in the worker, as perpetual-futures-style Positions filled against the live Book

The Paper account trades like a perpetual-futures venue (Kraken Pro, Hyperliquid): long or short any size, leverage 1x–10x, margin set aside per Position, a liquidation price, 0.05% fees when taking from the Book and 0.02% when resting, no funding (Marcin, 2026-12-03). Spot with borrowing was the alternative; shorts and leverage are awkward to explain there, and the people this is for read futures screens.

Fills are as honest as the data allows: a market Order walks the live Book Level by Level, so size costs slippage; a limit Order fills only when a real Trade prints through its price, since a resting order would wait in the queue at that price; our Orders never change the real Book. While a Market is Stale, new market and limit Orders are refused and Fills, Take-profits, Stop-losses and Liquidations pause until the Book is rebuilt (ADR 0007).

The Paper account is a pure module in the worker beside market state (ADR 0009's market layer), applied to every market event, so a Stop-loss or Liquidation is checked on every price, not once per Frame; the view gets the account in the Frame update and sends Orders as commands (ADR 0010). It trades on the live Feed only: in Replay and Stress mode the ticket is off, and live Positions keep being checked in the background. The account is kept in the browser across reloads, with a Reset to $10,000.

## Rules (Marcin, 2026-12-03, round 2)

- One Position per Market: an Order on the other side reduces it, and a large enough one flips it. Margin is set aside per Position (size × price ÷ leverage), so one Liquidation cannot reach the rest of the balance.
- Unrealised P&L and Liquidation use the mid price (halfway between best bid and best ask), so one odd Trade cannot liquidate; Take-profit and Stop-loss trigger on Trades, as a real stop does.
- Liquidation when the margin left falls below 0.5% of the Position's size; it closes like a market Order walking the Book, and what is left of its margin returns to the balance.
- Size is typed in USD (or in BTC/ETH by a switch), rounded to Coinbase's increments; under $10 is refused; leverage defaults to 1x. Limit Orders rest until cancelled; one that already crosses the Book fills at once as a taker.
- Time the tab was closed is caught up from Exchange REST 1-minute Candles: a Take-profit, Stop-loss, Liquidation or resting limit price that a Candle crossed fills at that price, and when one Candle crossed both a Take-profit and a Stop-loss, the Stop-loss counts. This is the one place the simulation knows less than an exchange would; the README says so.
- Fills, Take-profits, Stop-losses and Liquidations are announced politely, like Connection state (an addition to ADR 0014); prices still are not.
- The worker keeps the Paper account in IndexedDB, written after every change; without storage it runs in memory and says so.

## Layout

Direction T2 on the design canvas (Marcin, 2026-12-03): an always-visible ticket column on the right with the Paper account at its top, and a Positions / Orders / History / Stats panel under the chart, which gets narrower. T1 (ticket as a side-panel tab) hid the Book while trading; T3 (ticket under a shortened Book) left too few Levels to see what a market Order would walk.

On a phone (below 768 px) the ticket is a full-width sheet opened from Buy and Sell buttons fixed above the status bar, and the Positions panel stacks under the chart. Keyboard: B and S focus the ticket on Buy or Sell, Enter in any ticket field places the Order, Esc leaves the ticket; there is no one-key trading.

## As built (2026-12-03)

Settled while building it (spec #17, tickets #19–#28):

- Leverage is fixed per Position: an Order that adds to one keeps its leverage, and one that flips it opens the new Position at the Order's own leverage (#19).
- A Liquidation the Book is too thin to fill waits and is tried again on the next Book change; a Take-profit or Stop-loss that can't fill waits for the next Trade (#19).
- At most 20 limit Orders rest at once. A resting Order sets its Margin and maker fee aside from the balance until it fills or is cancelled. A limit Order may carry a Take-profit and Stop-loss, which go on the Position it opens or adds to, and are dropped when it only reduces one (#20).
- A Take-profit or Stop-loss a Trade reaches while the Book is Stale stays armed: it fires on the next Trade that reaches it after the Book is rebuilt, against that Book (#21).
- In Replay the ticket is off and says why; Close, Cancel, Take-profit and Stop-loss edits and Reset stay available, since they act on live Positions. In Stress mode the Paper account does not load (#24).
- The saved account carries a version. It changes only when a field changes meaning; a field added later needs no new version, since an older save gets it from a fresh account. A save that can't be read starts again at $10,000 (#25).
- The account is saved after every change, and at least once a minute while anything is open, so the save time says when the tab last watched it (#26).
- Catch-up walks each 1-minute Candle's price from the last close to its open, then to its low and high (low first when it closed up, high first when it closed down), then to its close; each Stop-loss, Take-profit, liquidation price or resting limit price along that path fills at its own price, a limit only when the path goes strictly through it. When one Candle crosses a Take-profit and a Stop-loss or a liquidation price, the loss counts. Catch-up reads at most 48 pages of 300 Candles a Market, ten days from the save; what lies past that is not caught up (#26).
- The Paper account and its UI load in their own chunks, after the first live Frame or Order, so the first load stays within ADR 0015's 150 KB; the trading chunks share a 25 KB gzipped cap of their own (`npm run budget`).

Settled in the code review (2026-12-03):

- The History keeps the newest 50 closed trades and says so; the Stats count every one.
- Limit Orders are refused while the Book is Stale, as market Orders are.
- Enter in any field of the ticket places the Order, as in any form; a single key on its own never does.
- The equity peak and max drawdown move with every Book change but are written with the next save (one after an event, or the once-a-minute heartbeat), not on every Book change.
- Isolated margin holds on every close, not only Liquidation: a Stop-loss, Take-profit, manual or caught-up close past the liquidation price loses the Position's margin and opening fee, never more. A Stop-loss at or beyond the liquidation price is refused, on an Order and on the Positions tab, since Liquidation would always come first.
- Every P&L the person is told (toasts, announcements, While you were away, the ticket's note, the chart's Take-profit and Stop-loss labels) is after both fees, the number the History shows for the same close. The chart's labels are what the whole Position would make closed there at the taker fee.
- A limit Order is placed whole or not at all: what its resting part sets aside is worked out after the crossing part filled, and the Order is refused if it does not fit. The ticket estimates a limit Order at its price: the crossing part's Fill and taker fee, the resting part at the maker fee, the margin and the liquidation price.
- The 25–100% buttons count all of an opposite Position, which needs no margin to reduce, and size a limit Order at its limit price.
- Trades that arrive while the Paper account's chunk loads and catches up wait for it and are applied in order when it attaches, against the Book as it is then.
- Catch-up uses the Candle the save fell in, whole: a Position's exit that Candle reached before the save would already have closed it live. A Candle acts only on what was there when it started, so an Order placed or a Position opened during it (the save's own minute, or live after an earlier catch-up stopped short) is left to the next Candle; Positions keep the time they opened for this. A Take-profit or Stop-loss changed during a Candle has no time kept and is used as it is.
- When the Exchange does not give every Candle, the save time stays at the end of the last Candle caught up until a Reset, so the next load fetches the rest again; While you were away says the catch-up is incomplete and will try again.
