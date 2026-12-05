# Coinbase feed: what was checked

Checked from a real Chrome on 2026-12-03, BTC-USD and ETH-USD, 15 seconds. The cloud sandbox cannot reach Coinbase, so this page is what implementers and tests build on.

## WebSocket (works without an account)

`wss://advanced-trade-ws.coinbase.com`. One `subscribe` message per channel: `{"type":"subscribe","product_ids":["BTC-USD","ETH-USD"],"channel":"<name>"}` with `heartbeats`, `level2` and `market_trades`.

- `sequence_num` is one counter per connection, across all channels, starting at 0 and contiguous. A skipped number is a Gap (ADR 0007).
- Every message: `{"channel","timestamp","sequence_num","events":[...]}`. Prices and sizes are decimal strings.
- `level2` arrives on channel `l2_data`. First a `snapshot` event per Market, then `update` events: `{"type","product_id","updates":[{"side":"bid"|"offer","event_time","price_level","new_quantity"}]}`. `new_quantity` `"0"` removes the Level. The ask side is called `offer`.
- `market_trades`: a `snapshot` event with recent trades, then `update` events: `{"type","trades":[{"product_id","trade_id","price","size","time","side":"BUY"|"SELL"}]}`. `side` is the **maker's** side: checked 2026-12-03 against `ticker` best bid and ask over 15 s, 106 of 118 `BUY` trades printed at the bid and 250 of 263 `SELL` trades at the ask. So the aggressor (taker) bought on `SELL` and sold on `BUY`; draw the up arrow for `SELL`.
- `heartbeats`: about one a second, `{"current_time","heartbeat_counter"}`; used by the watchdog.

Samples, one per kind (receive time in ms, a tab, then the message; snapshots cut to two Levels per side):

```
1796280487223	{"channel":"l2_data","timestamp":"2026-12-03T06:48:06.559799217Z","sequence_num":1,"events":[{"type":"snapshot","product_id":"BTC-USD","updates":[{"side":"bid","event_time":"2026-12-03T06:48:06.210574Z","price_level":"56962.43","new_quantity":"0.06255087"},{"side":"bid","event_time":"2026-12-03T06:48:06.210574Z","price_level":"56960.51","new_quantity":"0.00017853"},{"side":"offer","event_time":"2026-12-03T06:48:06.210574Z","price_level":"56962.44","new_quantity":"0.02"},{"side":"offer","event_time":"2026-12-03T06:48:06.210574Z","price_level":"56963.04","new_quantity":"0.00017853"}]}]}
1796280487224	{"channel":"l2_data","timestamp":"2026-12-03T06:48:06.586896473Z","sequence_num":2,"events":[{"type":"update","product_id":"BTC-USD","updates":[{"side":"bid","event_time":"2026-12-03T06:48:06.25809Z","price_level":"56965.41","new_quantity":"0.00017853"},{"side":"bid","event_time":"2026-12-03T06:48:06.25809Z","price_level":"56964.99","new_quantity":"0.00017853"}]}]}
1796280487400	{"channel":"market_trades","timestamp":"2026-12-03T06:48:06.745438562Z","sequence_num":17,"events":[{"type":"snapshot","trades":[{"product_id":"BTC-USD","trade_id":"1155430937","price":"56957.85","size":"0.00701921","time":"2026-12-03T06:48:06.637355Z","side":"SELL"}]}]}
1796280487420	{"channel":"heartbeats","timestamp":"2026-12-03T06:48:06.764114434Z","sequence_num":20,"events":[{"current_time":"2026-12-03 06:48:06.7623593 +0000 UTC m=+717.303198677","heartbeat_counter":717}]}
1796280487650	{"channel":"market_trades","timestamp":"2026-12-03T06:48:06.975408731Z","sequence_num":30,"events":[{"type":"update","trades":[{"product_id":"ETH-USD","trade_id":"859725740","price":"1596.72","size":"0.01594288","time":"2026-12-03T06:48:06.896974Z","side":"BUY"}]}]}
```

## Measured load (both Markets)

- About 1,700 Level updates a second (BTC-USD 920, ETH-USD 770) in about 37 `l2_data` messages a second, and 66 Trades a second.
- Raw JSON for updates: about 200 KB a second. The snapshots are large: 36,585 Levels for BTC-USD and 18,896 for ETH-USD, 6 MB together.

## REST

- The Advanced Trade public endpoints (`api.coinbase.com/api/v3/brokerage/market/...`) fail from a browser (no CORS).
- The Exchange API works from a browser: `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60` returns up to 300 rows of `[time, low, high, open, close, volume]`, newest first; `https://api.exchange.coinbase.com/products/BTC-USD` gives `quote_increment` (0.01) and `base_increment` (0.00000001) for integer ticks (ADR 0011).

## The ten Markets (checked 2026-12-04)

Ranked by 24h volume × last price from `GET /products/stats` on the Exchange API, USD Markets only, stablecoins left out (395 candidates). Increments from `GET /products/<id>`:

| Market   | Name          | 24h volume (USD) | quote_increment | base_increment |
| -------- | ------------- | ---------------- | --------------- | -------------- |
| BTC-USD  | Bitcoin       | 3,790M           | 0.01            | 0.00000001     |
| ETH-USD  | Ether         | 781M             | 0.01            | 0.00000001     |
| ZEC-USD  | Zcash         | 440M             | 0.01            | 0.00000001     |
| SOL-USD  | Solana        | 244M             | 0.01            | 0.00000001     |
| XRP-USD  | XRP           | 241M             | 0.0001          | 0.000001       |
| HYPE-USD | Hyperliquid   | 131M             | 0.01            | 0.001          |
| NEAR-USD | Near Protocol | 75M              | 0.0001          | 0.001          |
| SUI-USD  | Sui           | 30M              | 0.0001          | 0.1            |
| LINK-USD | Chainlink     | 23M              | 0.001           | 0.01           |
| ADA-USD  | Cardano       | 21M              | 0.00001         | 0.00000001     |

## Ticker (checked 2026-12-04)

The `ticker` channel is subscribed for all ten Markets (ADR 0018). `fixtures/coinbase-ticker.ndjson` was written from Coinbase's documented message shape and checked on 2026-12-04 against a live capture in a browser (BTC-USD, XRP-USD, ADA-USD): `{"channel":"ticker","timestamp","sequence_num","events":[{"type":"snapshot"|"update","tickers":[{"type":"ticker","product_id","price","volume_24_h","low_24_h","high_24_h","low_52_w","high_52_w","price_percent_chg_24_h","best_bid","best_ask","best_bid_quantity","best_ask_quantity"}]}]}`. Differences from the fixture, none of which the adapter reads: live messages carry no `client_id`, the snapshot comes as one message per Market, and `price_percent_chg_24_h` has about 14 decimals. Prices can arrive without a decimal point (`"50001"`). The adapter reads `price`, `volume_24_h`, `price_percent_chg_24_h`, `best_bid` and `best_ask`.
