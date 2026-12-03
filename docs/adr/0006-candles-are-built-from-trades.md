# Candles are built from trades in the browser

Candles at every interval (1s, 5s, 30s, 1m) are built from the trade stream, not taken from the exchange's candles channel, which offers only one interval and would differ from what replay rebuilds. On load, 1m candles are backfilled from Coinbase's public Exchange REST API (300 per request, ADR 0003) so the chart opens with thousands of candles; finer intervals cover only the current Session.
