# The view pulls from the worker once per Frame

The worker owns market state; the main thread keeps no copy of it, only what it paints (such as price points and the Candles already sent). After each Frame the main thread asks the worker for an update, and the worker answers with only what changed since the last one: the top 16 Levels per side and 60 for the depth chart, new Trades, appended Candles plus the forming Candle, and the stats. Because the main thread asks only when it is ready, a slow or hidden tab gets fewer, larger updates instead of a growing queue of messages. Pushing every change from the worker, or sending whole state each time, was rejected for that reason. Candle history is never resent whole.

Each pull names the Market on screen and the open side-panel tab; Trades are sent only while the Trades tab is open and the 60-Level depth only while the Depth tab is, so the update stays small.
