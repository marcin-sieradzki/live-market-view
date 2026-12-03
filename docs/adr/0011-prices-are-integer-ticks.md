# Prices and sizes are integers inside market state

Coinbase sends prices and sizes as decimal strings. Parsed to floats, they give rounding errors in Book keys and in cumulative totals. So the feed adapter converts each price to an integer count of the Market's tick size (and each size to an integer count of its base increment), and they are converted back to decimals only for display. Do not key the Book by float prices.

The Book keeps, per side, a map from price to size and a sorted array of prices kept sorted by binary-search insert. That is enough for the top 16 and the nearest 60 Levels; replace it with a tree only if the stress mode shows it is the bottleneck.
