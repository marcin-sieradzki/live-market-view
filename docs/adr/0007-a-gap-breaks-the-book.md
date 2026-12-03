# A gap in the feed breaks the book; it is rebuilt, never patched

Coinbase numbers every message. A skipped number or a dropped socket means some book updates were lost, and the book is silently wrong from then on. So any gap marks the book Stale on screen, the adapter resubscribes, and the book is rebuilt from the fresh snapshot. The Recording logs the gap, so replay shows it too. A heartbeat watchdog treats 5 seconds without a message as a dead connection and reconnects with exponential backoff and jitter (1 s, 2 s, 4 s, capped at 30 s). The top bar always names the Connection state in text, not only colour.

The main thread watches the worker and restarts it if it dies; the Book then rebuilds from a fresh snapshot and shows Stale until it has. The Recording lives in the worker, so a crash loses it; Replay starts again from the restart. Each panel sits in its own React error boundary, so a crash in one panel shows an error there instead of a blank page.

Connection states: **connecting** on the first connect only; **live** when connected and every Book is rebuilt; **stale** after a Gap, or when connected and still waiting for the snapshots; **reconnecting** when the connection is lost; **offline** after 3 failed attempts in a row (it keeps retrying). The worker is restarted on an `error` event or after 10 s without an answer to a pull, at most once every 5 s.
