# Coinbase Advanced Trade, behind a feed adapter

The feed is Coinbase Advanced Trade's public WebSocket (`level2` for the book, `market_trades` for trades) for BTC-USD and ETH-USD. Binance was rejected because binance.com is blocked in the US, where reviewers may open the demo, and its book needs a REST snapshot synced against a diff stream, while Coinbase sends the snapshot in the stream. Coinbase-specific code stays inside one feed adapter that turns messages into plain market events, so another exchange could be added without touching the rest.

That both channels and the public candles endpoint work from a browser without an account is still to be confirmed by a spike.

Both Markets are subscribed all the time on one socket, so switching Market is instant and the Recording covers both.
