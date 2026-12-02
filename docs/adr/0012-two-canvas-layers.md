# The chart is two stacked canvases

The base canvas holds the grid, the Candles, volume and the axes, and is redrawn only when the data or the view (pan, zoom, Interval, theme) changes. The top canvas holds what moves every Frame: the crosshair, the live price line and its glow, and the forming Candle. Redrawing thousands of Candles on every Frame was rejected; it is kept only as a switch in the stress mode, as the "before" of this change.
