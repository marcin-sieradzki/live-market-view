# Candles use exchange time; Replay uses receive time

A Trade's Candle is chosen by the time the exchange stamped on it, so Candles match the exchange's and do not shift with network delay. Replay is paced by the time each event reached the browser, so it plays back what the screen showed, delays and bursts included. Both times are stored in the Recording.
