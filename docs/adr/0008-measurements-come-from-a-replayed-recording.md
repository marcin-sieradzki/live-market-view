# Measurements come from a replayed Recording under a fixed load

Live message rates change all the time, so numbers taken from the live feed cannot be compared before and after a change. Every number in the README comes from one saved Recording played through the real pipeline in the stress mode, at x1, x10 and x50 its message rate. Tests use saved Recordings too and never call Coinbase. Playwright journeys and performance runs happen on Marcin's computer, not in the cloud.

The README compares four changes, each a switch in the stress mode: painting on every message vs once per Frame; redrawing the whole chart vs two layers (ADR 0012); rewriting every book cell vs only changed cells; parsing on the main thread vs in the worker (the main-thread path exists only for this comparison).

Numbers: FPS and frame time from the animation-frame loop, long frames from the Long Animation Frames API, and p50, p95 and p99 frame time from Playwright runs in Chrome on Marcin's Mac with 4x CPU throttling.

## As built

- Stress mode loads on demand (`?stress=1`) from chunks named `stress*`. The 150 KB budget counts what every visitor downloads, so the bundle check lists those chunks but does not count them.
- Higher loads replay exchange time faster, and paint per message keeps no backpressure: the backlog it builds is part of the finding.
- `npm run perf:stress` produces the table; it runs on Marcin's Mac.
