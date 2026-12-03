# Coinbase Advanced Trade, behind a feed adapter

The feed is Coinbase Advanced Trade's public WebSocket (`level2` for the book, `market_trades` for trades) for BTC-USD and ETH-USD. Binance was rejected because binance.com is blocked in the US, where reviewers may open the demo, and its book needs a REST snapshot synced against a diff stream, while Coinbase sends the snapshot in the stream. Coinbase-specific code stays inside one feed adapter that turns messages into plain market events, so another exchange could be added without touching the rest.

Checked in a real browser on 2026-12-03 (see `docs/coinbase-feed.md`): both channels work without an account. Advanced Trade's REST endpoints have no CORS, so the 1m backfill and each Market's tick size come from Coinbase's public Exchange REST API (`api.exchange.coinbase.com`) instead.

Both Markets are subscribed all the time on one socket, so switching Market is instant and the Recording covers both.
