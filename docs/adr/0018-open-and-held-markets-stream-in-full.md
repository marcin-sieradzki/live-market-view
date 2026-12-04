# Open and Held Markets stream in full on one connection; the rest only on the ticker

The view offers ten Markets: the Coinbase USD Markets with the most 24h volume, stablecoins left out, as checked on 2026-12-04 (BTC-USD, ETH-USD, ZEC-USD, SOL-USD, XRP-USD, HYPE-USD, NEAR-USD, SUI-USD, LINK-USD, ADA-USD). The list is fixed in code and revisited by hand (Marcin, 2026-12-04). Ranking live from a longer candidate list on every load was rejected: the list would reorder itself between visits and cost a request per candidate.

A Market's Book and Trades stream only while it is an Open Market (it has a tab, at most 4) or a Held Market (the Paper account has a Position or a resting Order in it, tab or not). Every other Market gets only the `ticker` channel, which carries what the Market picker shows: price, 24h change and 24h volume. Opening a fifth tab closes the least recently used tab that is not Held. Streaming all ten in full was rejected: each Market adds its own Level updates (BTC-USD alone is about 900 a second) and a snapshot of tens of thousands of Levels, and the worker parses every one of them. A Held Market streams with its tab closed so that Take-profits, Stop-losses and Liquidations are still checked against its real Book and Trades (ADR 0017).

All of it runs over one WebSocket. Coinbase's sequence number is one counter per connection, so a Gap cannot be pinned on one Market: every streamed Market goes Stale and is rebuilt (ADR 0007). One connection per Market was rejected: routing by `product_id` costs a field lookup, while each extra connection brings its own heartbeats, snapshots and reconnects, and parsing work is the same either way.

## Rules (Marcin, 2026-12-04)

- The Recording holds every streamed Market. Replay has one Playhead and one Interval across Markets; a tab whose Market is not in the Recording is disabled during Replay. An exported Recording names its Markets in the header; loading one shows its Markets as the tabs until Back to live restores the person's own.
- A newly opened Market backfills 1-minute Candles from the Exchange REST API as before; 1s, 5s and 30s Candles start when it opens.
- The Market picker's 1-hour sparkline comes from Exchange 1-minute Candles, fetched when the picker first opens, then extended from ticker prices. Starred Markets list first, then the rest by live 24h volume.
- A first visit opens BTC-USD and ETH-USD. The last tab cannot be closed. Open tabs, starred Markets and the Market on screen are kept in localStorage through the UI store (ADR 0016).
- A Fill, Take-profit, Stop-loss or Liquidation in a Market that is not on screen is announced with the Market's name, and its toast offers to show that Market.
- The ticket sizes in USD or the Market's base asset, rounded to each Market's own increments.
- `/` opens the Market picker; arrows and Enter pick, Esc closes. On a phone the tabs are one scrolling strip and the picker a full-screen sheet.
- The Market picker loads in its own lazy chunk on first open, with a cap of its own; the tabs live in the first-load chunk and make room within ADR 0015's 150 KB, which is not raised.
- Stress mode keeps replaying the two-Market fixture Recording, so the README's numbers stay comparable.

## Layout

Direction M2 on the design canvas (Marcin, 2026-12-04): Market tabs across the top bar, a "+ Market" button opening the Market picker, and T2 below unchanged. M1 (a watchlist rail on the left) took about 240 px from the chart and streamed only the Market on screen, so switching meant waiting for a fresh snapshot.

## As built (spec #33, 2026-12-04)

- The Market picker's cap is 36 KB gzipped. `npm run budget` counts toward it the picker's chunk and any chunk only the picker's chunks import (ui-sdk's Dialog splits off `sheet-presentation`, 13.2 KB). ui-sdk's Command was measured at 12 KB on its own, so the picker's rows are buttons under a plain search field, with Up and Down moving focus between them.
- The first load made room by building tailwind-merge with only the class groups the app uses (ADR 0015), dropping Vite's modulepreload polyfill, and keeping the Market names, 24h volume and the 1-hour lines in the picker's chunk. It stands at 150.0 KB: the next first-load byte needs room found first.
- Every Market's increments load at start, so a Market that joins never waits for them. The `ticker` channel is not recorded: tabs and picker rows show live figures in Replay too.
- A Market joining or leaving the streamed set marks its Book Stale with the reasons `joined` and `left`; the Feed's connection state does not change.
- Snapshots keep the streamed Markets, so a seek knows which Markets the Recording holds at the Playhead. The `.lmvr` file is version 2: its manifest, at the head of the gzipped payload, lists the Markets it holds; the 8-byte fixed header only gained the version number. A version 1 file reads as BTC-USD and ETH-USD.
- The 1-hour lines are fetched by the worker with the trading chunk's Candle fetcher (one request a Market), so the first load carries no second fetcher.
