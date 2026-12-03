# A Recording is the event log, replayed through the live pipeline

A Recording stores the market events as they arrived, each with its receive time, plus a Book Snapshot every 10 seconds. Replay feeds those events through exactly the same market-state code as live; live and replay differ only in where the events come from, so replay cannot drift from what was shown live. Seeking restores the nearest earlier Snapshot and plays forward from it. Storing rendered frames or derived candles instead was rejected: it would need a second code path and could not be replayed at another candle interval.

The Recording is a rolling window of the last 5 minutes, held in memory only (Marcin, 2026-12-03). The feed is busy (about 1,700 Level updates and 66 Trades a second, `docs/coinbase-feed.md`), so 5 minutes in a compact encoding is a few MB, memory stays flat, and nothing needs IndexedDB. Snapshots keep the nearest 1,000 Levels per side, far more than the 60 ever shown. Recording continues while a person replays, and Back to live jumps to now. A Recording can be exported to a file and loaded back, which is how the Stress mode gets the same load on every run (ADR 0008).

## As built

- Events are packed into typed arrays in 10-second chunks, each opening with a Snapshot. The oldest chunk is dropped only once a newer one starts, so the window holds between 5:00 and 5:10, and always starts at a Snapshot.
- A Snapshot carries more than the Book: Stale, the Gap count, Session stats and seen trade ids, so a recorded Gap replays as Stale.
- Heartbeats are not recorded. Candle backfill is kept outside the window and copied into Replay as live holds it.
- 5 minutes at the measured load takes about 9 MB (prices are 40-bit, because the real Book holds outlier asks near 30,000,000 USD).
- Exported as a gzipped `.lmvr` file with a versioned header (about 3 MB for 5 minutes of both Markets); a loaded file replays and stops at its end.
- Seeking restores a Snapshot of 1,000 Levels a side, so Levels beyond those can differ from live after removals. The Book shows at most 60, so nothing on screen differs.
